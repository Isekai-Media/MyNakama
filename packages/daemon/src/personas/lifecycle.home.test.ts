/** The open `/ws` stream reaches every client, the OBS overlay and any local page included, so `persona.lifecycle`
 *  carries no string from the user's home folder or the data dir, for every lifecycle kind, present or future, and no
 *  raw CLI screen text. The window's private lifecycle read keeps every entry whole. */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { EventBus } from '../core/eventBus.js';
import { defaultSettings } from '../settings/defaults.js';
import { wsRoutes, type WsDeps } from '../server/ws.js';
import { PersonaLifecycle, type LifecycleKind } from './lifecycle.js';

/** Every kind in the contract's union. The record makes a new kind a type error here; the parse below makes it a
 *  red test too (the daemon's tsconfig does not check tests). */
const KINDS: Record<LifecycleKind, true> = {
  spawn_requested: true, spawn_resolved: true, spawn_started: true, spawn_failed: true, first_output: true,
  stop_requested: true, exited: true, transcript_opened: true, transcript_closed: true, config_updated: true,
  filter_skip: true, filter_match: true, chat_injected: true, reply_drafted: true, reply_skipped: true,
};

function contractKinds(): string[] {
  const src = readFileSync(new URL('../../../contracts/src/personas.ts', import.meta.url), 'utf8');
  const union = /export type LifecycleKind =([^;]*);/.exec(src)?.[1] ?? '';
  return [...union.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
}

const HOME = homedir();
/** A data dir apart from the home, so the second root is proven on its own (a user may move it). */
const DATA = resolve('/nakama-elsewhere-data');
const win = process.platform === 'win32';
const fwd = (p: string) => p.replaceAll('\\', '/');

/** Each way a path under a root can be written into a string. */
function plants(root: string, label: string): string[] {
  const under = join(root, 'Documents', `secret-${label}`, 'thing.txt');
  return [
    under,
    fwd(under),
    `file:///${fwd(under).replace(/^\//, '')}`,
    ...(win ? [under.toLowerCase(), under.toUpperCase()] : []),
    `cd "${under}" && run`,
  ];
}
const PLANTS = [...plants(HOME, 'home'), ...plants(DATA, 'data'), '~/Documents/secret-tilde', '~\\Documents\\secret-tilde'];

/** True when a frame holds anything under either root, in any slash or case form, or a `~` home path. */
function leaks(frame: string): string[] {
  const found: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      const s = win ? fwd(v).toLowerCase() : v;
      for (const root of [HOME, DATA]) if (s.includes(win ? fwd(root).toLowerCase() : root)) found.push(v);
      if (/~[\\/]/.test(v)) found.push(v);
      if (v.includes('secret-')) found.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(JSON.parse(frame));
  return found;
}

describe('the open /ws stream carries no home-folder or data-dir string, for any lifecycle kind', () => {
  let app: FastifyInstance;
  let client: WebSocket | null = null;
  afterEach(async () => { client?.terminate(); client = null; await app?.close(); });

  async function openStream(bus: EventBus): Promise<string[]> {
    app = Fastify();
    await app.register(websocket);
    await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => [] }, sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'test');
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const frames: string[] = [];
    client = new WebSocket(address.replace('http:', 'ws:') + '/ws');
    await new Promise<void>((done, fail) => {
      client!.on('error', fail);
      client!.on('message', (d) => { frames.push(d.toString()); if (JSON.parse(d.toString()).type === 'hello') done(); });
    });
    return frames;
  }

  async function drain(bus: EventBus, frames: string[]): Promise<string[]> {
    const done = new Promise<void>((ok) => client!.on('message', (d) => { if (JSON.parse(d.toString()).type === 'sb.connection') ok(); }));
    bus.publish({ type: 'sb.connection', state: 'disconnected' });
    await done;
    return frames.filter((f) => JSON.parse(f).type === 'persona.lifecycle');
  }

  it('the walk covers every kind in the contract', () => {
    expect(Object.keys(KINDS).sort()).toEqual(contractKinds());
  });

  it('every kind, a planted path in the message and in every field shape: none arrives, the rest of the detail does', async () => {
    const bus = new EventBus();
    const frames = await openStream(bus);
    const life = new PersonaLifecycle({ personaId: 'p1', sessionsDir: join(DATA, 'sessions'), bus });
    const kinds = Object.keys(KINDS) as LifecycleKind[];
    for (const kind of kinds) {
      for (const plant of PLANTS) {
        life.record(kind, `${kind} at ${plant}`, {
          cwd: plant, command: plant, requested: plant, path: plant, error: `EPERM: open '${plant}'`,
          args: ['--model', 'x', plant], nested: { deep: [{ at: plant }] }, preview: `screen ${plant}`,
          pid: 42, words: 'plain words',
        });
      }
    }
    const lifecycle = await drain(bus, frames);
    expect(lifecycle).toHaveLength(kinds.length * PLANTS.length);
    expect(lifecycle.flatMap(leaks)).toEqual([]);
    for (const f of lifecycle) {
      const entry = JSON.parse(f).entry;
      expect(entry.detail).toEqual({ pid: 42, words: 'plain words' });
      expect(entry.message).toBe(entry.kind);
    }
    // The private read keeps every entry whole.
    expect(life.recent(1)[0]!.detail?.cwd).toBe(PLANTS.at(-1));
  });

  it('what the recorder writes today: the cwd, the resolved command path and the first screen do not arrive', async () => {
    const bus = new EventBus();
    const frames = await openStream(bus);
    const life = new PersonaLifecycle({ personaId: 'p1', sessionsDir: join(DATA, 'sessions'), bus });
    const cwd = join(DATA, 'personas', 'p1');
    const command = join(HOME, 'AppData', 'Roaming', 'npm', 'claude.cmd');
    life.record('spawn_requested', "start requested for 'claude'", { command: 'claude', args: ['--model', 'sonnet'], cwd });
    life.record('spawn_resolved', `resolved to ${command}`, { requested: 'claude', command, args: ['--model', 'sonnet'] });
    // Screen text can name the home in forms no root match sees (a short 8.3 name, a wrapped line), so it never leaves.
    life.record('first_output', 'first pty output (24 bytes)', { preview: 'Welcome to the CLI, Sam!', bytes: 24 });
    const [requested, resolved, first] = (await drain(bus, frames)).map((f) => JSON.parse(f).entry);
    expect(frames.flatMap(leaks)).toEqual([]);
    expect(requested).toMatchObject({ message: "start requested for 'claude'", detail: { command: 'claude', args: ['--model', 'sonnet'] } });
    expect(requested.detail).not.toHaveProperty('cwd');
    expect(resolved).toMatchObject({ message: 'spawn_resolved', detail: { requested: 'claude', args: ['--model', 'sonnet'] } });
    expect(resolved.detail).not.toHaveProperty('command');
    expect(first).toMatchObject({ message: 'first pty output (24 bytes)', detail: { bytes: 24 } });
    expect(first.detail).not.toHaveProperty('preview');
    // The window's private read keeps all three whole.
    const ring = life.recent();
    expect(ring.find((e) => e.kind === 'spawn_requested')?.detail?.cwd).toBe(cwd);
    expect(ring.find((e) => e.kind === 'spawn_resolved')?.detail?.command).toBe(command);
    expect(ring.find((e) => e.kind === 'first_output')?.detail?.preview).toBe('Welcome to the CLI, Sam!');
  });
});
