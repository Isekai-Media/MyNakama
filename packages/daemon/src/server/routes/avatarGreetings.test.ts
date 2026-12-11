/**
 * A renderer that connects mid-session (an OBS source restarted) is greeted with what is still
 * current: the last presence while it is fresh, so it never thinks the desk is empty and dozes off.
 * Through the real /avatar route and a real hub; the fake client is an injected WebSocket.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { PRESENCE_FRESH_MS, PresenceSignal } from '../../brain/agents/presence.js';

vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});

let app: FastifyInstance;
let presence: PresenceSignal;
let now = 0;

beforeEach(async () => {
  now = 10 * 60_000;
  presence = new PresenceSignal();
  const bus = new EventBus();
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, {
    hub: new AvatarHub({ bus }),
    store: {} as never,
    bus,
    greetings: () => [presence.greeting(now)].filter((c) => c !== null),
  });
  await app.ready();
});
afterEach(async () => { await app.close(); });

const LANDED_DEADLINE_MS = 2000;

async function connect(source: string) {
  const received: unknown[] = [];
  const ws = await app.injectWS(`/avatar?source=${source}`, {}, { onInit: (s) => s.on('message', (m: Buffer) => received.push(JSON.parse(m.toString()))) });
  return { received, ws };
}

/** A hold: what arrived in the first 30 ms. Only for checks that nothing is sent. */
async function greetedWith(source = 'overlay'): Promise<unknown[]> {
  const { received, ws } = await connect(source);
  await new Promise((r) => setTimeout(r, 30));
  ws.terminate();
  return received;
}

/** A positive: waits for the greeting to arrive under a named deadline, never a longer sleep. */
async function greetedWithAtLeast(greeting: unknown, source = 'overlay'): Promise<void> {
  const { received, ws } = await connect(source);
  try {
    await vi.waitFor(() => expect(received).toContainEqual(greeting), { timeout: LANDED_DEADLINE_MS, interval: 5 });
  } finally {
    ws.terminate();
  }
}

it('a fresh presence greets the new renderer', async () => {
  presence.sample(now - 60_000, 1000, 'game');
  await greetedWithAtLeast({ v: 1, cmd: 'presence', active: true, foreground: { kind: 'game' } });
});

it('an old presence is never sent', async () => {
  presence.sample(now - PRESENCE_FRESH_MS, 1000, 'game');
  expect((await greetedWith()).filter((c) => (c as { cmd: string }).cmd === 'presence')).toEqual([]);
});

it('no presence yet, no greeting', async () => {
  expect(await greetedWith()).toEqual([]);
});
it('a listen player learns its own id so another window cannot claim its audio', async () => {
  await greetedWithAtLeast({ v: 1, cmd: 'listenReady', rendererId: 'r1' }, 'listen');
});
