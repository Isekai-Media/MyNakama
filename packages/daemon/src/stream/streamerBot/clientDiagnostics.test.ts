import { afterEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { SbClient } from './client.js';
import { EventBus } from '../../core/eventBus.js';
import { logger } from '../../core/logger.js';
import Fastify from 'fastify';
import { healthRoute, type HealthDeps } from '../../server/routes/health.js';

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
const sockets = WebSocket as unknown as { instances: Array<{ emit: (event: string, ...args: unknown[]) => void; sent: Array<{ id: string }>; close: () => void }> };
let client: SbClient;
afterEach(() => { client?.stop(); vi.useRealTimers(); vi.clearAllMocks(); sockets.instances.length = 0; });

it('keeps retries in reconnecting, logging and publishing only real transitions through recovery and stop', async () => {
  vi.useFakeTimers();
  const bus = new EventBus();
  const states: string[] = [];
  bus.subscribe(e => { if (e.type === 'sb.connection') states.push(e.state); });
  client = new SbClient({ url: 'ws://127.0.0.1:1', password: '', reconnectIntervalMs: 1000, onChat: () => {}, bus });
  client.start();
  for (let i = 0; i < 3; i++) {
    sockets.instances.at(-1)!.emit('error', new Error('ECONNREFUSED'));
    sockets.instances.at(-1)!.close();
    vi.advanceTimersByTime(30000);
  }
  expect(client.connectionState).toBe('reconnecting');
  expect(client.lastErrorMessage).toBe('ECONNREFUSED');
  expect(states).toEqual(['reconnecting']);
  expect(logger.info).toHaveBeenCalledTimes(1);
  const app = Fastify();
  await healthRoute(app, {
    sbConnected: () => client.connected, sbState: () => client.connectionState,
    personas: { counts: async () => ({ total: 0, enabled: 0 }) }, manager: { runningCount: () => 0 },
  } as unknown as HealthDeps);
  try {
    expect((await app.inject('/api/health')).json()).toMatchObject({ sbConnected: false, sbState: 'reconnecting' });
  } finally { await app.close(); }
  const socket = sockets.instances.at(-1)!;
  socket.emit('open');
  socket.emit('message', Buffer.from(JSON.stringify({ request: 'Hello' })));
  socket.emit('message', Buffer.from(JSON.stringify({ id: socket.sent.at(-1)!.id, status: 'ok' })));
  expect(client.connected).toBe(true);
  socket.close();
  client.stop();
  client.stop();
  expect(states).toEqual(['reconnecting', 'connected', 'disconnected', 'reconnecting', 'disconnected']);
  expect(logger.info).toHaveBeenCalledTimes(states.length);
  const socketCount = sockets.instances.length;
  vi.advanceTimersByTime(60000);
  expect(sockets.instances).toHaveLength(socketCount);
  expect(states).toEqual(['reconnecting', 'connected', 'disconnected', 'reconnecting', 'disconnected']);
});

it('keeps repeated handshake failures quiet while retaining the error for diagnostics', () => {
  vi.useFakeTimers();
  const bus = new EventBus();
  const publish = vi.spyOn(bus, 'publish');
  client = new SbClient({ url: 'ws://127.0.0.1:1', password: '', reconnectIntervalMs: 1000, onChat: () => {}, bus });
  client.start();
  for (let i = 0; i < 3; i++) {
    const socket = sockets.instances.at(-1)!;
    socket.emit('message', Buffer.from(JSON.stringify({ request: 'Hello' })));
    socket.emit('message', Buffer.from(JSON.stringify({ id: socket.sent.at(-1)!.id, status: 'error', error: 'fixture rejection' })));
    // Discovery unavailable, then the single reduced Subscribe is refused too.
    socket.emit('message', Buffer.from(JSON.stringify({ id: socket.sent.at(-1)!.id, status: 'error' })));
    socket.emit('message', Buffer.from(JSON.stringify({ id: socket.sent.at(-1)!.id, status: 'error', error: 'fixture rejection' })));
    vi.advanceTimersByTime(30000);
  }
  expect(client.connectionState).toBe('reconnecting');
  expect(client.lastErrorMessage).toBe('fixture rejection');
  expect(publish).toHaveBeenCalledTimes(1);
  expect(logger.info).toHaveBeenCalledTimes(1);
  expect(logger.warn).not.toHaveBeenCalled();
});
