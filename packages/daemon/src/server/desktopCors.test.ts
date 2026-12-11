import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { afterEach, expect, it, vi } from 'vitest';
import { installLocalControlGuard } from './localControl.js';
import { ptyRoutes } from './routes/pty.js';

const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map(app => app.close())); });
async function server() {
  const app = Fastify();
  apps.push(app);
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  app.get('/api/personas', async () => [{ id: 'fixture' }]);
  app.put('/api/settings', async () => ({ ok: true }));
  return app;
}
const host = '127.0.0.1:3737';
it.each(['http://tauri.localhost', 'tauri://localhost', 'http://127.0.0.1:1421'])('exposes API responses to exactly %s', async origin => {
  const res = await (await server()).inject({ url: '/api/personas', headers: { host, origin } });
  expect(res.statusCode).toBe(200);
  expect(res.headers['access-control-allow-origin']).toBe(origin);
  expect(res.headers.vary).toContain('Origin');
});
it.each(['http://tauri.localhost', 'tauri://localhost'])('accepts JSON PUT preflight from %s without invoking a mutation', async origin => {
  const res = await (await server()).inject({ method: 'OPTIONS', url: '/api/settings', headers: {
    host, origin, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type',
  } });
  expect(res.statusCode).toBe(204);
  expect(res.headers['access-control-allow-origin']).toBe(origin);
  expect(res.headers['access-control-allow-methods']).toContain('PUT');
  expect(res.headers['access-control-allow-headers']?.toString().toLowerCase()).toContain('content-type');
});
it.each(['null', 'http://localhost:9999', 'http://tauri.localhost.evil.test', 'tauri://localhost.evil.test'])('refuses %s for API and preflight', async origin => {
  const app = await server();
  for (const method of ['GET', 'OPTIONS'] as const) {
    const res = await app.inject({ method, url: '/api/personas', headers: { host, origin, 'access-control-request-method': 'PUT' } });
    expect(res.statusCode).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  }
});
it('refuses a rebound Host even for the desktop', async () => {
  const res = await (await server()).inject({ url: '/api/personas', headers: { host: 'evil.test', origin: 'http://tauri.localhost' } });
  expect(res.statusCode).toBe(403);
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
});
it('keeps browser-free reads and adds no wildcard', async () => {
  const res = await (await server()).inject({ url: '/api/personas', headers: { host } });
  expect(res.statusCode).toBe(200);
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
});
it.each(['http://tauri.localhost', 'tauri://localhost'])('forwards only human arrow/Enter frames through the desktop PTY route (%s)', async origin => {
  const app = await server();
  const write = vi.fn();
  await app.register(websocket);
  await ptyRoutes(app, { manager: { get: () => ({ snapshot: '', onData: () => () => {}, resize() {}, write }) } as never });
  await app.ready();
  const ws = await app.injectWS('/api/pty/fixture', { headers: { host, origin } });
  expect(write).not.toHaveBeenCalled();
  const keys = ['\x1b[A', '\x1b[B', '\r'];
  for (const data of keys) ws.send(JSON.stringify({ type: 'input', data }));
  await vi.waitFor(() => expect(write.mock.calls.map(call => call[0])).toEqual(keys));
  ws.terminate();
});
