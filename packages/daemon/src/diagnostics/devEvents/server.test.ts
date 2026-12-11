/** The dev-event port: loopback only, the Dev Suite origin only, other hosts refused, the trigger behind its header and one at a time. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { request } from 'node:http';
const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { DEV_EVENT_CODES, DEV_EVENTS_ORIGIN_ENV, DEV_SUITE_DEFAULT_PORT, DEV_TRIGGER_HEADER } from '@nakama/contracts/devEvents';
import { DevEventHub } from './hub.js';
import { DEV_EVENT_READERS_MAX, DEV_SUITE_ORIGIN, devEventsOrigin, startDevEventServer, type DevEventServer } from './server.js';

let server: DevEventServer | undefined;
afterEach(async () => { await server?.close(); server = undefined; });

function call(port: number, path: string, o: { method?: string; headers?: Record<string, string>; body?: string; until?: (body: string) => boolean } = {}) {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; if (o.until?.(body)) { req.destroy(); resolve({ status: res.statusCode!, body, headers: res.headers }); } });
      res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(o.body);
  });
}

describe('the dev-event port', () => {
  it('binds 127.0.0.1 only and replays the ring as server-sent events', async () => {
    const hub = new DevEventHub();
    hub.emit('TURN_RECEIVED', 't-000000000001');
    server = await startDevEventServer({ port: 0, hub });
    const sse = await call(server.port, '/events', { until: (body) => body.includes('data: ') });
    expect(sse.headers['content-type']).toBe('text/event-stream');
    expect(sse.body).toMatch(/^: attached\n\ndata: \{"v":1,"service":"nakama.daemon.http","state":"ok","code":"TURN_RECEIVED","trace":"t-000000000001","at":\d+\}/);
    const codes = JSON.parse((await call(server.port, '/codes')).body);
    expect(Object.keys(codes.codes)).toEqual(Object.keys(DEV_EVENT_CODES));
    expect(JSON.parse((await call(server.port, '/recent')).body).events).toHaveLength(1);
  });
  it('opens a reader at once on an empty ring (the headers are sent before any event)', async () => {
    const hub = new DevEventHub();
    server = await startDevEventServer({ port: 0, hub });
    const opened = await call(server.port, '/events', { until: (body) => body.length > 0 });
    expect(opened.status).toBe(200);
    expect(opened.body).toBe(': attached\n\n');
  });
  it('answers only the Dev Suite page origin; any other origin, loopback included, gets 403 on reads and on the preflight', async () => {
    server = await startDevEventServer({ port: 0, hub: new DevEventHub(), allowedOrigin: 'http://127.0.0.1:4391' });
    const ok = await call(server.port, '/recent', { headers: { origin: 'http://127.0.0.1:4391' } });
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe('http://127.0.0.1:4391');
    const preflight = { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': DEV_TRIGGER_HEADER } };
    expect((await call(server.port, '/trigger/voice-turn', { ...preflight, headers: { ...preflight.headers, origin: 'http://127.0.0.1:4391' } })).status).toBe(204);
    for (const origin of ['http://localhost:9999', 'http://127.0.0.1:5173', 'http://127.0.0.1:4390', 'https://evil.example']) {
      expect((await call(server.port, '/events', { headers: { origin } })).status).toBe(403);
      expect((await call(server.port, '/trigger/voice-turn', { ...preflight, headers: { ...preflight.headers, origin } })).status).toBe(403);
    }
    expect((await call(server.port, '/recent')).status).toBe(200); // no Origin: the trigger script
  });
  it('takes the Dev Suite default origin, overridden only by an exact 127.0.0.1 origin', () => {
    expect(devEventsOrigin({})).toBe(`http://127.0.0.1:${DEV_SUITE_DEFAULT_PORT}`);
    expect(devEventsOrigin({ [DEV_EVENTS_ORIGIN_ENV]: 'http://127.0.0.1:4391' })).toBe('http://127.0.0.1:4391');
    for (const raw of ['http://localhost:4391', 'http://127.0.0.1', 'http://127.0.0.1:4391/', '*', 'https://evil.example']) expect(devEventsOrigin({ [DEV_EVENTS_ORIGIN_ENV]: raw })).toBe(DEV_SUITE_ORIGIN);
  });
  it('refuses any Host but 127.0.0.1:<port>, localhost included (the port binds 127.0.0.1 only)', async () => {
    server = await startDevEventServer({ port: 0, hub: new DevEventHub() });
    expect((await call(server.port, '/recent', { headers: { host: 'evil.example' } })).status).toBe(421);
    expect((await call(server.port, '/recent', { headers: { host: `localhost:${server.port}` } })).status).toBe(421);
  });
  it('caps live readers at DEV_EVENT_READERS_MAX (503 above it)', async () => {
    server = await startDevEventServer({ port: 0, hub: new DevEventHub() });
    const open: Array<() => void> = [];
    const attach = () => new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server!.port, path: '/events' }, res => { open.push(() => req.destroy()); resolve(res.statusCode!); res.resume(); });
      req.on('error', reject); req.end();
    });
    for (let i = 0; i < DEV_EVENT_READERS_MAX; i++) expect(await attach()).toBe(200);
    expect(await attach()).toBe(503);
    for (const close of open) close();
  });
  it('runs one trigger turn at a time (429 while one runs)', async () => {
    let release!: () => void;
    const trigger = vi.fn(() => new Promise<{ trace: string; status: number }>(resolve => { release = () => resolve({ trace: 't-1', status: 200 }); }));
    server = await startDevEventServer({ port: 0, hub: new DevEventHub(), trigger });
    const o = { method: 'POST', body: JSON.stringify({ pcm: 'AAAA' }), headers: { [DEV_TRIGGER_HEADER]: '1' } };
    const first = call(server.port, '/trigger/voice-turn', o);
    await vi.waitFor(() => expect(trigger).toHaveBeenCalledTimes(1));
    expect((await call(server.port, '/trigger/voice-turn', o)).status).toBe(429);
    release();
    expect((await first).status).toBe(200);
    const again = call(server.port, '/trigger/voice-turn', o);
    await vi.waitFor(() => expect(trigger).toHaveBeenCalledTimes(2));
    release();
    expect((await again).status).toBe(200);
  });
  it('runs the trigger only with the dev header, and has no trigger route when none is given', async () => {
    const trigger = vi.fn(async () => ({ trace: 't-1', status: 200 }));
    server = await startDevEventServer({ port: 0, hub: new DevEventHub(), trigger });
    const body = JSON.stringify({ pcm: 'AAAA' });
    expect((await call(server.port, '/trigger/voice-turn', { method: 'POST', body })).status).toBe(403);
    const fired = await call(server.port, '/trigger/voice-turn', { method: 'POST', body, headers: { [DEV_TRIGGER_HEADER]: '1', 'content-type': 'application/json' } });
    expect(JSON.parse(fired.body)).toEqual({ trace: 't-1', status: 200 });
    expect(trigger).toHaveBeenCalledWith('AAAA');
    await server.close();
    server = await startDevEventServer({ port: 0, hub: new DevEventHub() });
    expect((await call(server.port, '/trigger/voice-turn', { method: 'POST', body, headers: { [DEV_TRIGGER_HEADER]: '1' } })).status).toBe(404);
  });
});
