/**
 * A reconnect logs the gap (chat never drops, the ruled criterion): Streamer.bot does not replay what was sent while
 * the socket was down, so the one honest record is when it went down and when it came back. Fake socket, fake clock.
 */
import { afterEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { SbClient } from './client.js';
import { EventBus } from '../../core/eventBus.js';
import { logger } from '../../core/logger.js';

vi.mock('../../core/logger.js', () => ({ logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class Socket extends EventEmitter {
    static OPEN = 1;
    static instances: Socket[] = [];
    readyState = 1;
    sent: Array<{ id: string }> = [];
    constructor() { super(); Socket.instances.push(this); }
    send(data: string) { this.sent.push(JSON.parse(data)); }
    close() { this.emit('close', 1006, Buffer.from('fixture')); }
  }
  return { default: Socket };
});
type FakeSocket = { emit: (event: string, ...args: unknown[]) => void; sent: Array<{ id: string }>; close: () => void };
const sockets = WebSocket as unknown as { instances: FakeSocket[] };
let client: SbClient;
afterEach(() => { client?.stop(); vi.useRealTimers(); vi.clearAllMocks(); sockets.instances.length = 0; });

const connect = (socket: FakeSocket) => {
  socket.emit('open');
  socket.emit('message', Buffer.from(JSON.stringify({ request: 'Hello' })));
  socket.emit('message', Buffer.from(JSON.stringify({ id: socket.sent.at(-1)!.id, status: 'ok' })));
};
const gaps = () => vi.mocked(logger.warn).mock.calls.filter(([f]) => (f as { evt?: string }).evt === 'streamerbot.gap').map(([f]) => f);

it('a connection that drops and comes back logs one gap line with the down and up times', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-17T20:00:00Z'));
  client = new SbClient({ url: 'ws://127.0.0.1:1', password: '', reconnectIntervalMs: 1000, onChat: () => {}, bus: new EventBus() });
  client.start();
  connect(sockets.instances.at(-1)!);
  expect(client.connected).toBe(true);
  expect(gaps()).toEqual([]); // the first connect is no gap
  const down = Date.now();
  sockets.instances.at(-1)!.close();
  vi.advanceTimersByTime(30_000);
  const up = Date.now();
  connect(sockets.instances.at(-1)!);
  expect(client.connected).toBe(true);
  expect(gaps()).toEqual([{ evt: 'streamerbot.gap', downAt: new Date(down).toISOString(), upAt: new Date(up).toISOString(), ms: up - down }]);
});

it('a stop is no gap: nothing is logged when the client shuts down', () => {
  vi.useFakeTimers();
  client = new SbClient({ url: 'ws://127.0.0.1:1', password: '', reconnectIntervalMs: 1000, onChat: () => {}, bus: new EventBus() });
  client.start();
  connect(sockets.instances.at(-1)!);
  client.stop();
  expect(gaps()).toEqual([]);
});

it('drop, then stop while it reconnects, then start: the stopped time is no part of the next gap', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-17T20:00:00Z'));
  client = new SbClient({ url: 'ws://127.0.0.1:1', password: '', reconnectIntervalMs: 1000, onChat: () => {}, bus: new EventBus() });
  client.start();
  connect(sockets.instances.at(-1)!);
  sockets.instances.at(-1)!.close(); // dropped: it is reconnecting
  vi.advanceTimersByTime(500);
  client.stop(); // a stop while down clears the gap
  vi.advanceTimersByTime(600_000);
  client.start();
  connect(sockets.instances.at(-1)!);
  expect(gaps()).toEqual([]); // the comeback after a stop is a fresh start, not a gap
  const down = Date.now();
  sockets.instances.at(-1)!.close();
  vi.advanceTimersByTime(2_000);
  const up = Date.now();
  connect(sockets.instances.at(-1)!);
  expect(gaps()).toEqual([expect.objectContaining({ downAt: new Date(down).toISOString(), upAt: new Date(up).toISOString(), ms: up - down })]);
});

it('two flaps log two gaps, each with its own down and up times', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-17T20:00:00Z'));
  client = new SbClient({ url: 'ws://127.0.0.1:1', password: '', reconnectIntervalMs: 1000, onChat: () => {}, bus: new EventBus() });
  client.start();
  connect(sockets.instances.at(-1)!);
  const flap = (downMs: number) => {
    const down = Date.now();
    sockets.instances.at(-1)!.close();
    vi.advanceTimersByTime(downMs);
    const up = Date.now();
    connect(sockets.instances.at(-1)!);
    return { downAt: new Date(down).toISOString(), upAt: new Date(up).toISOString(), ms: up - down };
  };
  const first = flap(3_000);
  vi.advanceTimersByTime(60_000);
  const second = flap(7_000);
  expect(gaps()).toEqual([{ evt: 'streamerbot.gap', ...first }, { evt: 'streamerbot.gap', ...second }]);
});
