/**
 * settingsSecret — the Streamer.bot password is write-only through the daemon API.
 * Found on a live walk; confirmed here.
 *
 * `server/routes/settings.ts` answers GET /api/settings, and every PUT, with `settings.get()` whole, so
 * the response carries `streamerBot.password` in clear text. The UI then puts it in a
 * `type="password"` field (masked on screen, but in the DOM, React state and devtools) and
 * sends it back on every save.
 *
 * Who can read it: the local-control guard (F8) keeps out other machines and foreign web
 * origins, but any process on the streamer's machine that omits an Origin header passes it —
 * including a persona or pool CLI that has a network-capable tool (safe mode off, or a future
 * tool-using role). The password is the key to Streamer.bot's WebSocket, and Streamer.bot can
 * run actions that start programs: it is a code-execution credential, not a display setting.
 *
 * Ruling pinned here: secrets are WRITE-ONLY. No response ever carries the value; a PUT that
 * leaves the field out keeps the stored value; the UI's round-trip (send back exactly what GET
 * returned) never overwrites the stored value with a placeholder. How the UI learns "a password
 * is set" (a boolean, a fixed mask) is the builder's choice — the pins do not name a field.
 *
 * Fakes only: Fastify `inject`, a temp settings dir, no Streamer.bot, no network listener.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsRoutes } from './settings.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { SecureKeyStore } from '../../core/secureKeyStore.js';
import { SB_PASSWORD_KEY, SbPassword } from '../../settings/sbPassword.js';

const SECRET = 'sb-pass-7f3a91c2-do-not-echo';

let dir: string;
let app: FastifyInstance;
let store: SettingsStore;
const applySbConnection = vi.fn();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-settings-secret-'));
  const base = defaultSettings();
  const keys = await SecureKeyStore.load(dir);
  await keys.set(SB_PASSWORD_KEY, SECRET);
  store = new SettingsStore({ ...base, dataDir: dir }, { sbPassword: new SbPassword(keys, {}) });
  applySbConnection.mockReset();
  app = Fastify();
  await settingsRoutes(app, {
    bus: { publish: vi.fn() } as never,
    settings: store,
    dispatcher: { getBotUsernames: () => [], setBotUsernames: vi.fn() } as never,
    applySbConnection,
    sbState: () => 'disconnected',
  });
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('the Streamer.bot password never leaves the daemon', () => {
  it('RED today: GET /api/settings does not carry the password', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SECRET);
  });

  it('RED today: a PUT that changes another field does not echo the password back', async () => {
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { theme: 'dark' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SECRET);
  });

  it('RED today: a PUT that sets a NEW password does not echo the new value either', async () => {
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { streamerBot: { password: 'brand-new-secret-42' } } });
    expect(res.body).not.toContain('brand-new-secret-42');
    expect(store.sbPassword().value()).toBe('brand-new-secret-42');
  });
});

describe('guards: write-only must not lose the stored secret', () => {
  it('a PUT that leaves the password out keeps it, and the live reconnect uses the stored one', async () => {
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { streamerBot: { url: 'ws://127.0.0.1:8081/' } } });
    expect(store.sbPassword().value()).toBe(SECRET);
    expect(applySbConnection).toHaveBeenCalledWith(expect.objectContaining({ password: SECRET, url: 'ws://127.0.0.1:8081/' }));
  });

  it('the UI round-trip (PUT back exactly what GET returned) never overwrites the stored password', async () => {
    const got = (await app.inject({ method: 'GET', url: '/api/settings' })).json() as { settings: { streamerBot: Record<string, unknown> } };
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { streamerBot: got.settings.streamerBot } });
    expect(store.sbPassword().value()).toBe(SECRET);
  });
});
