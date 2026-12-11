/** Every behaviour script the choreographer saves also goes to the overlay, live; a renderer that
 *  connects while one is still playing is greeted with it. Round trip: the command leaves the hub. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScriptChannel, scriptDurationMs } from './scriptChannel.js';
import { SCRIPT_VERSION, ScriptStore, type BehaviourScript } from './choreography.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { PresenceSignal } from './presence.js';

vi.mock('../../core/logger.js', () => ({ logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }));

const T0 = Date.parse('2026-10-16T09:00:00Z');
const stretch: BehaviourScript = {
  version: SCRIPT_VERSION,
  id: 'stretch-20261016-0900',
  createdAt: new Date(T0).toISOString(),
  source: 'rules',
  steps: [
    { atSeconds: 0, mood: 'bright', intent: 'stretch', holdSeconds: 8 },
    { atSeconds: 8, mood: 'calm', intent: 'look_around', holdSeconds: 6 },
  ],
};

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-scripts-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

it('a script lasts until its last step ends', () => {
  expect(scriptDurationMs(stretch)).toBe(14_000);
});

it('saved to the folder and sent on the avatar channel, as the engine reads it', async () => {
  const send = vi.fn();
  const channel = new ScriptChannel({ store: new ScriptStore(dir), send, now: () => T0 });
  await channel.save(stretch);
  expect(await readdir(join(dir, 'choreography'))).toHaveLength(1);
  expect(send).toHaveBeenCalledWith({ v: 1, cmd: 'behaviourScript', script: stretch });
});

it('a late renderer is greeted with the latest script only while it is still playing', async () => {
  let now = T0;
  const channel = new ScriptChannel({ store: new ScriptStore(dir), send: vi.fn(), now: () => now });
  expect(channel.greeting()).toBeNull();
  await channel.save(stretch);
  now = T0 + 10_000;
  expect(channel.greeting()).toEqual({ v: 1, cmd: 'behaviourScript', script: stretch });
  now = T0 + 14_000;
  expect(channel.greeting()).toBeNull();
});

it('round trip: the script and presence leave the hub as JSON lines on /avatar', async () => {
  const hub = new AvatarHub({ bus: new EventBus() });
  const lines: string[] = [];
  hub.addClient((line) => lines.push(line), 'overlay');
  const channel = new ScriptChannel({ store: new ScriptStore(dir), send: (cmd) => hub.broadcast(cmd), now: () => T0 });
  await channel.save(stretch);
  hub.broadcast(new PresenceSignal().sample(T0, 1000, 'game')!);
  const sent = lines.map((l) => JSON.parse(l));
  expect(sent[0]).toEqual({ v: 1, cmd: 'behaviourScript', script: stretch });
  expect(sent[1]).toEqual({ v: 1, cmd: 'presence', active: true, foreground: { kind: 'game' } });
});
