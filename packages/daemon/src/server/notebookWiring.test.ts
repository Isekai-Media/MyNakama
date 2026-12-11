/**
 * The notebook section showed a red "fail to fetch" error. Two roots, both measured on the running daemon: the notebook's routes were written and tested but never
 * given to the server (so `GET /api/notebook` fell to the overlay's catch-all 404), and the desktop window's
 * preflight for a write was refused, because the write carries `x-nakama-ui` and the preflight allowed only
 * `content-type` (so the page's fetch failed before it left the window).
 */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installLocalControlGuard } from './localControl.js';
import { notebookRoutes } from './routes/notebook.js';
import { screenshotRoutes } from './routes/screenshots.js';

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const HOST = '127.0.0.1:3737';
const DESKTOP = ['http://tauri.localhost', 'tauri://localhost'];
const apps: FastifyInstance[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.close())); });

const owner = {
  root: async () => '/nakama/memories/notebook',
  tree: async () => ({ files: [], active: null, askBeforeKeeping: true }),
};
async function server(opener = vi.fn()) {
  const app = Fastify();
  apps.push(app);
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  await notebookRoutes(app, { owner } as never, { opener });
  await app.ready();
  return { app, opener };
}

it('the server is given the notebook and mounts its routes before the overlay catch-all', () => {
  const index = src('../index.ts');
  const http = src('./http.ts');
  expect(index).toMatch(/\n    notebook,\n/);
  expect(http).toContain("import { notebookRoutes } from './routes/notebook.js';");
  expect(http).toContain("notebook?: Pick<Notebook, 'owner'>;");
  const mounted = http.indexOf('if (opts.notebook) await notebookRoutes(app, opts.notebook);');
  expect(mounted).toBeGreaterThan(-1);
  expect(mounted).toBeLessThan(http.indexOf('await overlayRoutes(app'));
});

it.each(DESKTOP)('the desktop window (%s) reads the notebook', async (origin) => {
  const { app } = await server();
  const res = await app.inject({ url: '/api/notebook', headers: { host: HOST, origin } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ files: [], askBeforeKeeping: true });
  expect(res.headers['access-control-allow-origin']).toBe(origin);
});

it.each(DESKTOP)('the desktop window (%s) may send the panel header: the preflight for a notebook write passes, then the write runs', async (origin) => {
  const { app, opener } = await server();
  const preflight = await app.inject({ method: 'OPTIONS', url: '/api/notebook/reveal', headers: {
    host: HOST, origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-nakama-ui',
  } });
  expect(preflight.statusCode).toBe(204);
  expect(String(preflight.headers['access-control-allow-headers']).toLowerCase().split(/,\s*/)).toEqual(expect.arrayContaining(['content-type', 'x-nakama-ui']));
  expect(opener).not.toHaveBeenCalled(); // a preflight never runs the route
  const shown = await app.inject({ method: 'POST', url: '/api/notebook/reveal', headers: { host: HOST, origin, 'content-type': 'application/json', 'x-nakama-ui': '1' }, payload: '{}' });
  expect(shown.statusCode).toBe(200);
  expect(opener).toHaveBeenCalledTimes(1);
  expect(opener.mock.calls[0]![1]).toEqual(['/nakama/memories/notebook']); // the notebook's own root, never text from the request
});

it('the header is allowed to the app only: another site is refused whatever it asks for, and no other header gets through', async () => {
  const { app, opener } = await server();
  for (const origin of ['http://evil.test', 'null', 'http://tauri.localhost.evil.test']) {
    const res = await app.inject({ method: 'OPTIONS', url: '/api/notebook/reveal', headers: {
      host: HOST, origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-nakama-ui',
    } });
    expect(res.statusCode, origin).toBe(403);
    expect(res.headers['access-control-allow-headers'], origin).toBeUndefined();
    const write = await app.inject({ method: 'POST', url: '/api/notebook/reveal', headers: { host: HOST, origin, 'content-type': 'application/json', 'x-nakama-ui': '1' }, payload: '{}' });
    expect(write.statusCode, origin).toBe(403);
  }
  const other = await app.inject({ method: 'OPTIONS', url: '/api/notebook/reveal', headers: {
    host: HOST, origin: DESKTOP[0], 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-nakama-ui,authorization',
  } });
  expect(other.statusCode).toBe(403);
  // A write without the header (a form, a simple request) is still refused by the route itself.
  const bare = await app.inject({ method: 'POST', url: '/api/notebook/reveal', headers: { host: HOST, 'content-type': 'application/json' }, payload: '{}' });
  expect(bare.statusCode).toBe(403);
  expect(opener).not.toHaveBeenCalled();
});

it('the screenshots panel sends the same header, so its preflight passes too', async () => {
  expect(src('./routes/screenshots.ts')).toContain('x-nakama-ui');
  expect(screenshotRoutes).toBeTypeOf('function');
  const { app } = await server();
  const res = await app.inject({ method: 'OPTIONS', url: '/api/screenshots/prefs', headers: {
    host: HOST, origin: DESKTOP[0], 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type, x-nakama-ui',
  } });
  expect(res.statusCode).toBe(204);
});
