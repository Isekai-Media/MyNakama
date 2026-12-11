import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { afterEach, describe, expect, it } from 'vitest';
import { installLocalControlGuard } from './localControl.js';

const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

async function server(panelPort?: number) {
  const app = Fastify();
  apps.push(app);
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737, panelPort });
  await app.register(websocket);
  app.get('/probe', async () => ({ ok: true }));
  app.get('/assets/overlay.js', async () => 'export {};');
  app.get('/assets/overlay.css', async () => 'body {}');
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/ws', { websocket: true }, (socket) => { socket.on('message', () => socket.send('ok')); });
  app.get('/socket', { websocket: true }, (socket) => { socket.on('message', () => socket.send('ok')); });
  await app.ready();
  return app;
}

describe('local control policy', () => {
  describe.each(['127.0.0.1', 'localhost', '[::1]'])('daemon origin %s', (hostname) => {
    const host = `${hostname}:3737`;
    const origin = `http://${host}`;

    it.each(['/assets/overlay.js', '/assets/overlay.css', '/api/health'])('allows %s with its own Origin', async (url) => {
      const response = await (await server()).inject({ url, headers: { host, origin } });
      expect(response.statusCode).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe(origin);
    });

    it('allows the live connection with its own Origin', async () => {
      const ws = await (await server()).injectWS('/ws', { headers: { host, origin } });
      try {
        const received = new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))));
        ws.send('probe');
        expect(await received).toBe('ok');
      } finally {
        ws.terminate();
      }
    });

    it.each(['/assets/overlay.js', '/assets/overlay.css', '/api/health', '/ws'])('refuses hostile Origin on %s', async (url) => {
      const response = await (await server()).inject({
        url,
        headers: {
          host, origin: 'https://hostile.example',
          ...(url === '/ws' ? { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } : {}),
        },
      });
      expect(response.statusCode).toBe(403);
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  it.each(['127.0.0.1:3737', 'localhost:1421', '[::1]:3737'])('allows browser-free loopback Host %s', async (host) => {
    expect((await (await server()).inject({ url: '/probe', headers: { host } })).statusCode).toBe(200);
  });

  it.each(['evil.example:3737', '127.0.0.1.evil.example', 'evil@localhost:3737', 'localhost:3737/path', 'localhost:99999'])('refuses invalid/rebound Host %s even with a trusted Origin', async (host) => {
    expect((await (await server()).inject({ url: '/probe', headers: { host, origin: 'http://127.0.0.1:1421' } })).statusCode).toBe(403);
  });

  it.each(['null', '', 'http://127.0.0.1:1421.evil.example', 'http://localhost:1421/path', 'https://localhost:1421'])('refuses unlisted Origin %s', async (origin) => {
    expect((await (await server()).inject({ url: '/probe', headers: { host: 'localhost', origin } })).statusCode).toBe(403);
  });

  it('derives panel origins from configured panelPort and includes the daemon origin', async () => {
    const app = await server(5123);
    for (const origin of ['http://localhost:5123', 'http://127.0.0.1:5123', 'http://127.0.0.1:3737']) {
      expect((await app.inject({ url: '/probe', headers: { host: 'localhost', origin } })).statusCode).toBe(200);
    }
    expect((await app.inject({ url: '/probe', headers: { host: 'localhost', origin: 'http://localhost:1421' } })).statusCode).toBe(403);
  });

  it('allows WS with the original panel Host forwarded by the avatar/event proxy', async () => {
    const ws = await (await server()).injectWS('/socket', { headers: { host: '127.0.0.1:1421', origin: 'http://127.0.0.1:1421' } });
    const received = new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))));
    ws.send('probe');
    expect(await received).toBe('ok');
    ws.terminate();
  });

  it('refuses a rebound Host on WS even without Origin', async () => {
    await expect((await server()).injectWS('/socket', { headers: { host: 'evil.example:3737' } })).rejects.toThrow();
  });
});
