import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { EventBus } from '../core/eventBus.js';
import { logger } from '../core/logger.js';
import { defaultSettings } from '../settings/defaults.js';
import { wsRoutes, type WsDeps } from '../server/ws.js';
import { PersonaLifecycle } from './lifecycle.js';

// The open `/ws` stream reaches every client, the OBS overlay included. A persona's transcript lives under the
// sessions folder in the user's home, so its path stays in the lifecycle ring (the window's private read) and never
// rides `persona.lifecycle` onto the stream.
describe('the open /ws stream never carries a transcript path', () => {
  let root: string;
  let app: FastifyInstance;
  let client: WebSocket | null = null;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-lifecycle-ws-'));
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    client?.terminate(); client = null;
    await app?.close();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  /** A real bus behind the real `/ws` route, and one plain client (no opt-in) that collects every frame. */
  async function openStream(bus: EventBus): Promise<string[]> {
    app = Fastify();
    await app.register(websocket);
    await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => [] }, sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'test');
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const frames: string[] = [];
    client = new WebSocket(address.replace('http:', 'ws:') + '/ws');
    await new Promise<void>((resolve, reject) => {
      client!.on('error', reject);
      client!.on('message', (d) => { frames.push(d.toString()); if (JSON.parse(d.toString()).type === 'hello') resolve(); });
    });
    return frames;
  }

  /** Every frame sent before the barrier event has arrived. */
  async function drain(bus: EventBus, frames: string[]): Promise<string[]> {
    const done = new Promise<void>((resolve) => client!.on('message', (d) => { if (JSON.parse(d.toString()).type === 'sb.connection') resolve(); }));
    bus.publish({ type: 'sb.connection', state: 'disconnected' });
    await done;
    return frames.filter((f) => JSON.parse(f).type === 'persona.lifecycle');
  }

  const naming = (frames: string[], dir: string) =>
    frames.filter((f) => f.includes(JSON.stringify(dir).slice(1, -1)) || f.includes(dir.replaceAll('\\', '/')));

  it('open, a caller\'s transcript field, a dropped stream and a close: the events arrive, the path does not', async () => {
    const bus = new EventBus();
    const frames = await openStream(bus);
    const sessionsDir = join(root, 'sessions');
    const life = new PersonaLifecycle({ personaId: 'p1', sessionsDir, bus });

    const path = await life.openTranscript();
    expect(path).not.toBeNull();
    // What `module.ts` records on a spawn and an exit: the transcript beside the pid.
    life.record('spawn_started', 'pid 42 started', { pid: 42, transcript: life.transcriptPath });
    const stream = (life as unknown as { transcript: { stream: NodeJS.WritableStream } }).transcript.stream;
    stream.emit('error', Object.assign(new Error(`EIO: i/o error, write '${path}'`), { code: 'EIO' }));
    await life.openTranscript();
    life.closeTranscript();

    const lifecycle = await drain(bus, frames);
    expect(lifecycle.map((f) => JSON.parse(f).entry.kind)).toEqual(['transcript_opened', 'spawn_started', 'transcript_closed', 'transcript_opened', 'transcript_closed']);
    expect(naming(frames, sessionsDir)).toEqual([]);
    expect(JSON.parse(lifecycle[1]!).entry.detail).toEqual({ pid: 42 }); // the rest of a detail still goes

    // The window's private read keeps every path.
    const ring = life.recent();
    expect(ring.find((e) => e.kind === 'spawn_started')?.detail?.transcript).toBe(path);
    expect(ring.filter((e) => typeof e.detail?.path === 'string' && (e.detail.path as string).startsWith(sessionsDir))).toHaveLength(4);
  });

  it('a failed open: the fs error quotes the folder, and the stream gets the kind and message without it', async () => {
    const bus = new EventBus();
    const frames = await openStream(bus);
    const sessionsDir = join(root, 'not-a-folder');
    await writeFile(sessionsDir, 'a file where the sessions folder should be');
    const life = new PersonaLifecycle({ personaId: 'p1', sessionsDir, bus });

    expect(await life.openTranscript()).toBeNull();
    const lifecycle = await drain(bus, frames);
    expect(lifecycle).toHaveLength(1);
    expect(JSON.parse(lifecycle[0]!).entry.message).toMatch(/transcript open failed/);
    expect(naming(frames, sessionsDir)).toEqual([]);
    expect(String(life.recent()[0]?.detail?.error)).toContain(sessionsDir); // the ring keeps the error whole
  });
});
