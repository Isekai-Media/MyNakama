/**
 * The Streamer.bot password through a settings patch and the settings routes: write-only, saved to the key store,
 * never in settings.json, never in a GET or PUT answer. A %TEMP% data folder per test; made-up values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { SecureKeyStore } from '../core/secureKeyStore.js';
import { SB_PASSWORD_KEY, SbPassword } from './sbPassword.js';
import { settingsRoutes } from '../server/routes/settings.js';

const SAVED = 'made-up-saved-pass-0b6f';
const TYPED = 'made-up-typed-pass-e2a8';

let dir: string;
let keys: SecureKeyStore;
let store: SettingsStore;
const fileText = () => readFile(join(dir, 'settings.json'), 'utf8');
const sbOnDisk = async () => JSON.parse(await fileText()).streamerBot as Record<string, unknown>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-password-patch-'));
  keys = await SecureKeyStore.load(dir);
  await keys.set(SB_PASSWORD_KEY, SAVED);
  store = new SettingsStore({ ...defaultSettings(), dataDir: dir }, { sbPassword: new SbPassword(keys, {}) });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

describe('write-only password patch', () => {
  it('preserves the secret on a blank input and does not persist response metadata', async () => {
    await store.update({ streamerBot: { password: '', passwordSet: true } as never });
    expect(store.sbPassword().value()).toBe(SAVED);
    const sb = await sbOnDisk();
    expect(sb).not.toHaveProperty('passwordSet');
    expect(sb).not.toHaveProperty('password');
  });

  it('a typed password goes to the key store, never to settings.json', async () => {
    await store.update({ streamerBot: { password: TYPED } });
    expect((await SecureKeyStore.load(dir)).get(SB_PASSWORD_KEY)).toBe(TYPED);
    expect(await fileText()).not.toContain(TYPED);
    expect(await sbOnDisk()).not.toHaveProperty('password');
  });

  it('clears only with an explicit action, without persisting that action', async () => {
    await store.update({ streamerBot: { clearPassword: true } as never });
    expect(store.sbPassword().value()).toBe('');
    expect(store.sbPassword().state()).toBe('none');
    expect((await SecureKeyStore.load(dir)).state(SB_PASSWORD_KEY)).toBe('absent');
    expect(await sbOnDisk()).not.toHaveProperty('clearPassword');
  });

  it('rejects conflicting replacement and clearing without changing the secret', async () => {
    await expect(store.update({ streamerBot: { password: 'replacement', clearPassword: true } as never })).rejects.toMatchObject({ statusCode: 400 });
    expect(store.sbPassword().value()).toBe(SAVED);
  });

  it.each([{ password: null }, { password: 17 }, { clearPassword: 'true' }])('rejects invalid password action %j', async (patch) => {
    await expect(store.update({ streamerBot: patch as never })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('a settings store with no key store refuses a password patch (503) and writes nothing', async () => {
    const bare = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await expect(bare.update({ streamerBot: { password: TYPED } })).rejects.toMatchObject({ statusCode: 503 });
    await expect(fileText()).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('an initial settings object that still names a password never keeps or writes it', async () => {
    const legacy = { ...defaultSettings(), dataDir: dir, streamerBot: { ...defaultSettings().streamerBot, password: TYPED } };
    const s = new SettingsStore(legacy as never, { sbPassword: new SbPassword(keys, {}) });
    expect(s.get().streamerBot).not.toHaveProperty('password');
    await s.update({ theme: 'dark' });
    expect(await fileText()).not.toContain(TYPED);
  });
});

describe('GET and PUT /api/settings never carry the value', () => {
  let app: FastifyInstance;
  const applySbConnection = vi.fn();
  beforeEach(async () => {
    applySbConnection.mockReset();
    app = Fastify();
    await settingsRoutes(app, {
      bus: { publish: vi.fn() } as never, settings: store,
      dispatcher: { getBotUsernames: () => [], setBotUsernames: vi.fn() } as never,
      applySbConnection, sbState: () => 'disconnected',
    });
  });
  afterEach(async () => { await app.close(); });

  it('GET says set, never the value', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SAVED);
    expect(res.json().settings.streamerBot).toMatchObject({ passwordSet: true, authState: 'set' });
    expect(res.json().settings.streamerBot).not.toHaveProperty('password');
  });

  it('a PUT of a new password does not echo it; the live reconnect gets it from the key store', async () => {
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { streamerBot: { password: TYPED } } });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(TYPED);
    expect(res.body).not.toContain(SAVED);
    expect(applySbConnection).toHaveBeenCalledWith(expect.objectContaining({ password: TYPED }));
  });

  it('a PUT that leaves the password out keeps it, and the UI round-trip never overwrites it', async () => {
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { streamerBot: { url: 'ws://127.0.0.1:8081/' } } });
    expect(applySbConnection).toHaveBeenCalledWith(expect.objectContaining({ password: SAVED, url: 'ws://127.0.0.1:8081/' }));
    const got = (await app.inject({ method: 'GET', url: '/api/settings' })).json() as { settings: { streamerBot: Record<string, unknown> } };
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { streamerBot: got.settings.streamerBot } });
    expect(res.body).not.toContain(SAVED);
    expect(store.sbPassword().value()).toBe(SAVED);
    expect(await fileText()).not.toContain(SAVED);
  });
});
