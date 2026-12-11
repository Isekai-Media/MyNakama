/** The security layer's config routes (B1): GET answers the config, the defaults, the address options and the hard
 *  caps; PUT re-reads the body through `readSecurityLayerConfig` and never trusts a field of it. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import Fastify, { type FastifyInstance } from 'fastify';
import { securityRoutes } from './security.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { sanitizeText } from '../../security/layer/check.js';
import {
  ADDRESS_OPTIONS, DEFAULT_SECURITY_LAYER_CONFIG, HARD_CAPS, LAYER_CHANNELS, readSecurityLayerConfig, type SecurityLayerConfig,
} from '../../security/layer/contract.js';

let app: FastifyInstance;
afterEach(async () => { await app?.close(); });

async function setup(initial: unknown = undefined, log?: SecurityLayerLog) {
  let stored: SecurityLayerConfig = readSecurityLayerConfig(initial);
  const settings = {
    securityLayer: () => stored,
    setSecurity: vi.fn(async (raw: unknown) => { stored = readSecurityLayerConfig(raw); return stored; }),
  };
  app = Fastify();
  // The daemon's own JSON parser (server/http.ts): a plain JSON.parse, so an own "__proto__" key reaches the route.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = (body as string).trim();
    if (text === '') return done(null, {});
    try { done(null, JSON.parse(text)); } catch (err) { done(Object.assign(err as Error, { statusCode: 400 }), undefined); }
  });
  await securityRoutes(app, { settings, ...(log ? { log } : {}) });
  await app.ready();
  return { settings, stored: () => stored };
}

it('GET answers the config, the defaults, the options per channel and the caps', async () => {
  await setup({ chat: { address: 'streamer', maxChars: 80, holdForReview: true } });
  const res = await app.inject({ url: '/api/security/config' });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.config.chat).toEqual({ address: 'streamer', maxChars: 80, holdForReview: true });
  expect(body.defaults).toEqual(DEFAULT_SECURITY_LAYER_CONFIG);
  expect(body.options).toEqual(ADDRESS_OPTIONS);
  expect(body.caps).toEqual(HARD_CAPS);
  expect(body.channels).toEqual([...LAYER_CHANNELS]);
});

it('PUT stores the re-read body: a hostile field is ignored, a forbidden option fails closed, a big limit is clamped', async () => {
  const { settings, stored } = await setup();
  const hostile = {
    chat: { address: 'streamer', maxChars: 200, holdForReview: true, bypass: true },
    mic: { address: 'subscribers', maxChars: 1_000_000, holdForReview: false },
    alert: { address: 'streamer' },
    chatCliSafeMode: false,
    admin: { everything: true },
  };
  const res = await app.inject({ method: 'PUT', url: '/api/security/config', payload: JSON.stringify(hostile).replace('{', '{"__proto__":{"polluted":true},'), headers: { 'content-type': 'application/json' } });
  expect(res.statusCode).toBe(200);
  expect(settings.setSecurity).toHaveBeenCalledOnce();
  const saved = stored();
  expect(saved.chat).toEqual({ address: 'streamer', maxChars: 200, holdForReview: true });
  // A forbidden option fails closed: the mic to the streamer, an alert (everyone only) held.
  expect(saved.mic).toEqual({ address: 'streamer', maxChars: HARD_CAPS.mic, holdForReview: false });
  expect(saved.alert).toEqual({ ...DEFAULT_SECURITY_LAYER_CONFIG.alert, holdForReview: true });
  expect(res.json().config).toEqual(saved);
  expect(JSON.stringify(saved)).not.toMatch(/bypass|admin|chatCliSafeMode|polluted/);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it('PUT of something that is not an object is refused, and nothing is written', async () => {
  const { settings } = await setup();
  for (const payload of ['[1,2]', '"everyone"', 'null']) {
    const res = await app.inject({ method: 'PUT', url: '/api/security/config', payload, headers: { 'content-type': 'application/json' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid' });
  }
  expect(settings.setSecurity).not.toHaveBeenCalled();
});

// ── Step 2: the log the layer keeps, and the held lines the streamer lets through or throws away ──

function seeded() {
  const log = new SecurityLayerLog(() => 1_700_000_000_000);
  log.record('chat', { decision: { kind: 'drop', reason: 'sender_not_allowed' }, text: sanitizeText('hi from a viewer') });
  const released = vi.fn();
  const held = log.hold('mic', { decision: { kind: 'hold', reason: 'held_for_review', text: 'say hello' }, text: sanitizeText('say hello') }, released);
  return { log, released, held };
}

it('GET /api/security/config says whether the layer is switched on (a log is composed)', async () => {
  await setup();
  expect((await app.inject({ url: '/api/security/config' })).json().active).toBe(false);
  await app.close();
  await setup(undefined, new SecurityLayerLog());
  expect((await app.inject({ url: '/api/security/config' })).json().active).toBe(true);
});

it('GET /api/security/log answers the entries and the waiting lines, sanitized text only', async () => {
  const { log, held } = seeded();
  await setup(undefined, log);
  const res = await app.inject({ url: '/api/security/log' });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.active).toBe(true);
  expect(body.entries).toEqual(log.list());
  expect(body.entries.map((e: { kind: string }) => e.kind)).toEqual(['drop', 'hold']);
  expect(body.held).toEqual([held]);
});

it('with no log composed the log is empty and says so, and a release or discard is a 409', async () => {
  await setup();
  expect((await app.inject({ url: '/api/security/log' })).json()).toEqual({ active: false, entries: [], held: [] });
  for (const act of ['release', 'discard']) {
    const res = await app.inject({ method: 'POST', url: `/api/security/held/L1/${act}` });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'inactive' });
  }
});

it('a release runs the held line exactly once; a second release is a 404', async () => {
  const { log, released, held } = seeded();
  await setup(undefined, log);
  const first = await app.inject({ method: 'POST', url: `/api/security/held/${held.id}/release` });
  expect(first.statusCode).toBe(200);
  expect(first.json()).toEqual({ ok: true, id: held.id, resolved: 'released' });
  expect(released).toHaveBeenCalledOnce();
  const again = await app.inject({ method: 'POST', url: `/api/security/held/${held.id}/release` });
  expect(again.statusCode).toBe(404);
  expect(released).toHaveBeenCalledOnce();
  expect(log.held()).toEqual([]);
  expect(log.list().at(-1)).toMatchObject({ id: held.id, resolved: 'released' });
});

it('a discard never runs the line, and a released or discarded line cannot come back', async () => {
  const { log, released, held } = seeded();
  await setup(undefined, log);
  const res = await app.inject({ method: 'POST', url: `/api/security/held/${held.id}/discard` });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, id: held.id, resolved: 'discarded' });
  const release = await app.inject({ method: 'POST', url: `/api/security/held/${held.id}/release` });
  expect(release.statusCode).toBe(404);
  expect(released).not.toHaveBeenCalled();
});

it('an unknown id is a 404, the prototype’s names included', async () => {
  const { log, released } = seeded();
  await setup(undefined, log);
  for (const id of ['L999', '__proto__', 'constructor', 'L1']) {
    for (const act of ['release', 'discard']) {
      const res = await app.inject({ method: 'POST', url: `/api/security/held/${id}/${act}` });
      expect(res.statusCode, `${id} ${act}`).toBe(404);
      expect(res.json()).toMatchObject({ error: 'not_found' });
    }
  }
  expect(released).not.toHaveBeenCalled();
});
