import Fastify from 'fastify';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installLocalControlGuard } from '../localControl.js';
import { OVERLAYS } from '@nakama/contracts/overlays';
import { WS_OPEN_TYPES } from '../ws.js';
import { DESKTOP_MODE_CSP, DESKTOP_MODE_PAGE, OVERLAY_PAGES, PLAIN_OVERLAY_PAGES, overlayRoutes } from './overlays.js';

const HOST = '127.0.0.1:3737';
const ORIGIN = `http://${HOST}`;
const PAGE = '<!doctype html><title>Nakama fixture</title><script src="/assets/app.js"></script>';
let root: string;
let app: ReturnType<typeof Fastify>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-overlay-test-'));
  const dist = join(root, 'packages/ui/dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(join(dist, 'index.html'), PAGE);
  for (const [name, body] of Object.entries({ 'app.js': 'export const ready = true;', 'app.css': 'body{}', 'voice.wasm': 'wasm', 'image.png': 'png' })) {
    await writeFile(join(dist, 'assets', name), body);
  }
  await writeFile(join(root, 'private.js'), 'outside-secret');
  app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  app.put('/api/settings', async () => ({ ok: true }));
  await overlayRoutes(app, root);
});
afterEach(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });

it.each(['/overlay/avatar?persona=tovar', '/overlay/chat', '/overlay/chat/settings', '/overlay/chat/desk'])('serves built page without Vite at %s', async url => {
  const res = await app.inject({ url, headers: { host: HOST } });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toContain('text/html');
  expect(res.body).toBe(PAGE);
});
it.each([['app.js', 'text/javascript'], ['app.css', 'text/css'], ['voice.wasm', 'application/wasm'], ['image.png', 'image/png']])('serves %s with its MIME type', async (name, type) => {
  const res = await app.inject({ url: `/assets/${name}`, headers: { host: HOST } });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toContain(type);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
});
it.each(['/assets/%2e%2e/%2e%2e/%2e%2e/private.js', '/assets/..%5c..%5c..%5cprivate.js', '/assets/%252e%252e/private.js', '/assets/C:%5cprivate.js', '/assets/app.js%00', '/.env', '/assets/.hidden.js', '/assets/app.js.map'])('refuses unsafe or non-public path %s', async url => {
  const res = await app.inject({ url, headers: { host: HOST } });
  expect(res.statusCode).toBeGreaterThanOrEqual(400);
  expect(res.body).not.toContain('outside-secret');
});
it('refuses a directory junction escaping dist', async () => {
  const outside = join(root, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'private.js'), 'outside-secret');
  await symlink(outside, join(root, 'packages/ui/dist/assets/escape'), 'junction');
  const res = await app.inject({ url: '/assets/escape/private.js', headers: { host: HOST } });
  expect(res.statusCode).toBe(404);
  expect(res.body).not.toContain('outside-secret');
});
it('supports HEAD, refuses writes and does not return HTML for missing assets or APIs', async () => {
  const res = await app.inject({ method: 'HEAD', url: '/assets/app.js', headers: { host: HOST } });
  expect(res.statusCode).toBe(200);
  expect(res.body).toBe('');
  for (const url of ['/assets/missing.js', '/api/missing', '/overlay/unknown', '/assets']) {
    expect((await app.inject({ url, headers: { host: HOST } })).statusCode).toBe(404);
  }
  expect((await app.inject({ method: 'POST', url: '/assets/app.js', headers: { host: HOST } })).statusCode).toBe(404);
});
it('keeps exact Origin/Host checks on pages and assets and allows same-origin API mutations', async () => {
  for (const url of ['/overlay/chat', '/assets/app.js']) {
    for (const headers of [{ host: HOST, origin: 'https://evil.example' }, { host: 'rebound.example:3737' }, { host: HOST, origin: `${ORIGIN}.evil.example` }]) {
      expect((await app.inject({ url, headers })).statusCode).toBe(403);
    }
  }
  const res = await app.inject({ method: 'PUT', url: '/api/settings', headers: { host: HOST, origin: ORIGIN } });
  expect(res.statusCode).toBe(200);
  expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
});
it('returns unavailable when UI has not been built', async () => {
  await rm(join(root, 'packages/ui/dist/index.html'));
  expect((await app.inject({ url: '/overlay/chat', headers: { host: HOST } })).statusCode).toBe(404);
});

it('an OBS source in desktop mode says so plainly instead of a 404, and comes back when streamer is on (desktop C5)', async () => {
  let active = false;
  const gated = Fastify();
  installLocalControlGuard(gated, { host: '127.0.0.1', port: 3737 });
  await overlayRoutes(gated, root, () => active);
  try {
    for (const url of ['/overlay/avatar', '/overlay/chat', '/overlay/chat/settings', '/overlay/chat/desk']) {
      const off = await gated.inject({ url, headers: { host: HOST } });
      expect(off.statusCode).toBe(200);
      expect(off.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(off.headers['x-content-type-options']).toBe('nosniff');
      expect(off.headers['cache-control']).toBe('no-cache');
      expect(off.headers['content-security-policy']).toBe(DESKTOP_MODE_CSP);
      expect(off.body).toBe(DESKTOP_MODE_PAGE);
      expect(off.body).toContain('Nakama is in desktop mode');
      expect(off.body).not.toMatch(/<script|<link|src=|href=/i);
    }
    expect((await gated.inject({ url: '/assets/app.js', headers: { host: HOST } })).statusCode).toBe(200);
    active = true;
    expect((await gated.inject({ url: '/overlay/avatar', headers: { host: HOST } })).body).toBe(PAGE);
  } finally {
    await gated.close();
  }
});

it('the test stage page is gone with the V1 library cut: /overlay/test-stage is not served', async () => {
  expect(OVERLAY_PAGES).not.toContain('/overlay/test-stage');
  expect((await app.inject({ url: '/overlay/test-stage', headers: { host: HOST } })).statusCode).toBe(404);
});

describe('NAKAMA_UI_DIST chooses the UI build the overlay serves', () => {
  const CHOSEN = '<!doctype html><title>Nakama snapshot</title><script src="/assets/snap.js"></script>';
  let chosen: string;
  let warn: ReturnType<typeof vi.fn>;
  let info: ReturnType<typeof vi.fn>;
  const pick = async (override: string | undefined) => {
    const picked = Fastify();
    installLocalControlGuard(picked, { host: '127.0.0.1', port: 3737 });
    await overlayRoutes(picked, root, () => true, { override, log: { warn, info } });
    return picked;
  };
  beforeEach(async () => {
    chosen = join(root, 'snapshot', 'dist');
    await mkdir(join(chosen, 'assets'), { recursive: true });
    await writeFile(join(chosen, 'index.html'), CHOSEN);
    await writeFile(join(chosen, 'assets', 'snap.js'), 'export const snapshot = true;');
    await writeFile(join(root, 'snapshot', 'private.js'), 'outside-secret');
    warn = vi.fn();
    info = vi.fn();
  });

  it('keeps packages/ui/dist when the variable is unset or blank, with no warning', async () => {
    for (const override of [undefined, '', '   ']) {
      const picked = await pick(override);
      try {
        expect((await picked.inject({ url: '/overlay/avatar', headers: { host: HOST } })).body).toBe(PAGE);
        expect((await picked.inject({ url: '/assets/app.js', headers: { host: HOST } })).statusCode).toBe(200);
      } finally { await picked.close(); }
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('serves the chosen index.html on every overlay page and its own assets, not the default dist', async () => {
    const picked = await pick(chosen);
    try {
      for (const url of ['/overlay/avatar', '/overlay/chat', '/overlay/chat/settings']) {
        expect((await picked.inject({ url, headers: { host: HOST } })).body).toBe(CHOSEN);
      }
      const asset = await picked.inject({ url: '/assets/snap.js', headers: { host: HOST } });
      expect(asset.statusCode).toBe(200);
      expect(asset.body).toBe('export const snapshot = true;');
      expect((await picked.inject({ url: '/assets/app.js', headers: { host: HOST } })).statusCode).toBe(404);
    } finally { await picked.close(); }
    expect(warn).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a missing folder', () => join(root, 'nowhere')],
    ['a folder with no index.html', () => join(root, 'snapshot')],
    ['a file, not a folder', () => join(root, 'private.js')],
    ['a folder whose index.html is a folder', async () => { const d = join(root, 'odd'); await mkdir(join(d, 'index.html'), { recursive: true }); return d; }],
  ])('falls back to packages/ui/dist with one clear line on %s', async (_label, make) => {
    const picked = await pick(await make());
    try {
      expect((await picked.inject({ url: '/overlay/avatar', headers: { host: HOST } })).body).toBe(PAGE);
    } finally { await picked.close(); }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.at(-1))).toMatch(/NAKAMA_UI_DIST.*packages[\\/]ui[\\/]dist/);
  });

  it('reads NAKAMA_UI_DIST itself when the routes register (the daemon wiring)', async () => {
    vi.stubEnv('NAKAMA_UI_DIST', chosen);
    const wired = Fastify();
    installLocalControlGuard(wired, { host: '127.0.0.1', port: 3737 });
    try {
      await overlayRoutes(wired, root);
      expect((await wired.inject({ url: '/overlay/avatar', headers: { host: HOST } })).body).toBe(CHOSEN);
    } finally { vi.unstubAllEnvs(); await wired.close(); }
  });

  it('never serves a file outside the chosen root', async () => {
    await symlink(join(root, 'snapshot'), join(chosen, 'assets', 'escape'), 'junction');
    const picked = await pick(chosen);
    try {
      for (const url of ['/assets/%2e%2e/%2e%2e/private.js', '/assets/..%5c..%5cprivate.js', '/assets/escape/private.js', '/../private.js']) {
        const res = await picked.inject({ url, headers: { host: HOST } });
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
        expect(res.body).not.toContain('outside-secret');
      }
    } finally { await picked.close(); }
  });
});

describe('the overlay pages are served from the one registry', () => {
  it('every registered overlay has its page; the plain pages stay; the desk is a plain page, never an overlay', () => {
    expect(OVERLAY_PAGES).toEqual([...OVERLAYS.map(o => o.path), ...PLAIN_OVERLAY_PAGES]);
    expect(OVERLAY_PAGES).toEqual(expect.arrayContaining(['/overlay/avatar', '/overlay/chat', '/overlay/chat/settings', '/overlay/chat/desk']));
    expect(OVERLAY_PAGES).toHaveLength(4);
    expect(OVERLAYS.map(o => o.path)).not.toContain('/overlay/chat/desk');
  });

  it('each overlay hears only open socket types, and its settings key is one the settings store holds', () => {
    for (const o of OVERLAYS) {
      for (const type of o.listens) expect(WS_OPEN_TYPES).toContain(type);
      expect(['chatOverlay', 'streamerSetup']).toContain(o.settingsKey);
    }
  });

  it.each(OVERLAYS.map(o => o.path))('serves the registered overlay page %s', async url => {
    const res = await app.inject({ url, headers: { host: HOST } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(PAGE);
  });
});
