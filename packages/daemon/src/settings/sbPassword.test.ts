/**
 * The Streamer.bot password's move out of settings.json (M0 to M5) and its one home after it. A real key store and a
 * real settings file in a %TEMP% data folder per test; failures are forced on the key store's write, the proof read
 * and the settings write. Made-up values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SecureKeyStore } from '../core/secureKeyStore.js';
import { migrateSbPassword, SB_PASSWORD_ENV, SB_PASSWORD_KEY, SbPassword, type SbKeyStore } from './sbPassword.js';
import { SettingsStore } from './store.js';
import { loadSettings } from './load.js';
import { publicSettings } from './publicSettings.js';

const PLAIN = 'made-up-sb-pass-3d9e';
const OTHER = 'made-up-older-value-71b0';
const FROM_ENV = 'made-up-env-pass-c44a';

let dir: string;
let path: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-sb-password-'));
  path = join(dir, 'settings.json');
});
afterEach(async () => {
  await chmod(path, 0o666).catch(() => undefined);
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** A settings file in the real shape of an older install: the password in plain text beside the other fields. */
async function olderInstall(password: unknown = PLAIN): Promise<string> {
  const text = JSON.stringify({ host: '127.0.0.1', port: 3737, theme: 'dark', streamerBot: { url: 'ws://127.0.0.1:8080/', password, reconnectIntervalMs: 5000, botUsernames: ['nightbot'] } }, null, 2);
  await writeFile(path, text);
  return text;
}
const onDisk = async () => JSON.parse(await readFile(path, 'utf8')) as { theme?: string; streamerBot: Record<string, unknown> };
const keysFile = () => readFile(join(dir, 'secrets', 'keys.json'), 'utf8').catch(() => '');

function logs() {
  const warn = vi.fn();
  const info = vi.fn();
  return { warn, info, said: () => JSON.stringify([...warn.mock.calls, ...info.mock.calls]) };
}
async function move(keys: SbKeyStore, over: { reload?: () => Promise<Pick<SbKeyStore, 'get'>> } = {}) {
  const log = logs();
  const result = await migrateSbPassword({ settingsPath: path, keys, reload: over.reload ?? (() => SecureKeyStore.load(dir)), warn: log.warn, info: log.info });
  return { result, log };
}
/** The real key store with one method made to fail. */
function failing(keys: SecureKeyStore, method: 'set' | 'delete'): SbKeyStore {
  return {
    get: (p) => keys.get(p), state: (p) => keys.state(p),
    set: method === 'set' ? async () => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); } : (p, v) => keys.set(p, v),
    delete: method === 'delete' ? async () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } : (p) => keys.delete(p),
  };
}

describe('the move, road by road', () => {
  it('M0: no plain value, no field: settings.json is not touched', async () => {
    const text = JSON.stringify({ theme: 'dark', streamerBot: { url: 'ws://127.0.0.1:8080/' } }, null, 2);
    await writeFile(path, text);
    const { result } = await move(await SecureKeyStore.load(dir));
    expect(result).toEqual({ road: 'M0', done: true, carry: '', notice: null });
    expect(await readFile(path, 'utf8')).toBe(text);
  });

  it('M0: an empty field (an older install with no password) is removed, nothing else changes', async () => {
    await olderInstall('');
    const { result } = await move(await SecureKeyStore.load(dir));
    expect(result.road).toBe('M0');
    const after = await onDisk();
    expect(after.streamerBot).not.toHaveProperty('password');
    expect(after.streamerBot).toMatchObject({ url: 'ws://127.0.0.1:8080/', botUsernames: ['nightbot'] });
    expect(after.theme).toBe('dark');
  });

  it('M2 then M3 then M4: written, proven from a fresh load, and only then removed from settings.json', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const { result, log } = await move(keys);
    expect(result).toEqual({ road: 'M2', done: true, carry: '', notice: null });
    expect((await SecureKeyStore.load(dir)).get(SB_PASSWORD_KEY)).toBe(PLAIN);
    const after = await onDisk();
    expect(after.streamerBot).not.toHaveProperty('password');
    expect(after.streamerBot).toMatchObject({ url: 'ws://127.0.0.1:8080/', reconnectIntervalMs: 5000, botUsernames: ['nightbot'] });
    expect(await readFile(path, 'utf8')).not.toContain(PLAIN);
    expect(await keysFile()).not.toContain(PLAIN);
    expect(log.said()).not.toContain(PLAIN);
  });

  it('M1: the key store already holds the same value (an earlier move stopped before M4): it is not written again, the field goes', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    await keys.set(SB_PASSWORD_KEY, PLAIN);
    const set = vi.spyOn(keys, 'set');
    const { result } = await move(keys);
    expect(result).toMatchObject({ road: 'M1', done: true, carry: '' });
    expect(set).not.toHaveBeenCalled();
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
  });

  it('M2: a DIFFERENT stored value loses to settings.json, the copy the streamer has been using', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    await keys.set(SB_PASSWORD_KEY, OTHER);
    const { result } = await move(keys);
    expect(result).toMatchObject({ road: 'M2', done: true });
    expect((await SecureKeyStore.load(dir)).get(SB_PASSWORD_KEY)).toBe(PLAIN);
  });

  it('M2: an UNREADABLE stored value (its salt replaced) is overwritten by the plain one', async () => {
    await olderInstall();
    const first = await SecureKeyStore.load(dir);
    await first.set(SB_PASSWORD_KEY, OTHER);
    await writeFile(join(dir, 'secrets', 'salt'), Buffer.alloc(16, 7).toString('base64'));
    const keys = await SecureKeyStore.load(dir);
    expect(keys.state(SB_PASSWORD_KEY)).toBe('unreadable');
    const { result } = await move(keys);
    expect(result).toMatchObject({ road: 'M2', done: true });
    expect((await SecureKeyStore.load(dir)).get(SB_PASSWORD_KEY)).toBe(PLAIN);
  });
});

describe('a failed step keeps the password working, logs no value, sets the notice, and finishes next boot', () => {
  it('the key store write fails: settings.json is byte for byte as it was, the plain copy is carried', async () => {
    const before = await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const { result, log } = await move(failing(keys, 'set'));
    expect(result).toEqual({ road: 'M2', done: false, failed: 'set', carry: PLAIN, notice: 'not-moved' });
    expect(await readFile(path, 'utf8')).toBe(before);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ step: 'M3-set', reason: 'EPERM' }), expect.any(String));
    expect(log.said()).not.toContain(PLAIN);
    const live = new SbPassword(keys, {}, result.carry, result.notice);
    expect(live.value()).toBe(PLAIN);
    expect(live.isSet()).toBe(true);
    expect(live.notice()).toBe('not-moved');
    // Next boot, with a key store that writes: M2 again, finished.
    const next = await move(await SecureKeyStore.load(dir));
    expect(next.result).toMatchObject({ road: 'M2', done: true, carry: '' });
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
  });

  it('the proof fails: the entry is deleted again and settings.json keeps the value', async () => {
    const before = await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const { result, log } = await move(keys, { reload: async () => ({ get: () => null }) });
    expect(result).toEqual({ road: 'M2', done: false, failed: 'proof', carry: PLAIN, notice: 'not-moved' });
    expect(keys.state(SB_PASSWORD_KEY)).toBe('absent');
    expect((await SecureKeyStore.load(dir)).state(SB_PASSWORD_KEY)).toBe('absent');
    expect(await readFile(path, 'utf8')).toBe(before);
    expect(log.said()).not.toContain(PLAIN);
  });

  it('the proof fails AND the delete fails: two copies, named as such, and the next boot takes M1', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const { result } = await move(failing(keys, 'delete'), { reload: async () => { throw new Error('EBUSY'); } });
    expect(result).toEqual({ road: 'M2', done: false, failed: 'proof', carry: PLAIN, notice: 'two-copies' });
    expect((await onDisk()).streamerBot.password).toBe(PLAIN);
    const next = await move(await SecureKeyStore.load(dir));
    expect(next.result).toMatchObject({ road: 'M1', done: true });
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
  });

  it('the settings write fails after the proof: two copies until the next save or boot; the key store copy is proven', async () => {
    await olderInstall();
    await chmod(path, 0o444); // read-only: the rename over it is refused
    const keys = await SecureKeyStore.load(dir);
    const { result, log } = await move(keys);
    expect(result).toEqual({ road: 'M2', done: false, failed: 'settings-write', carry: '', notice: 'two-copies' });
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ step: 'M4-settings-write' }), expect.any(String));
    expect((await onDisk()).streamerBot.password).toBe(PLAIN);
    expect((await SecureKeyStore.load(dir)).get(SB_PASSWORD_KEY)).toBe(PLAIN);
    await chmod(path, 0o666);
    const next = await move(await SecureKeyStore.load(dir));
    expect(next.result).toMatchObject({ road: 'M1', done: true });
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
  });

  it('a key store that cannot read its salt refuses the write: the failure is the set road, and the salt is untouched', async () => {
    await olderInstall();
    const first = await SecureKeyStore.load(dir);
    await first.set('obs-websocket', OTHER);
    const salt = await readFile(join(dir, 'secrets', 'salt'), 'utf8');
    await writeFile(join(dir, 'secrets', 'salt'), 'c2hvcnQ='); // a damaged (short) salt
    const { result } = await move(await SecureKeyStore.load(dir));
    expect(result).toMatchObject({ failed: 'set', carry: PLAIN });
    expect(await readFile(join(dir, 'secrets', 'salt'), 'utf8')).toBe('c2hvcnQ=');
    await writeFile(join(dir, 'secrets', 'salt'), salt);
    expect((await SecureKeyStore.load(dir)).get('obs-websocket')).toBe(OTHER);
  });
});

describe('after the move: the settings store never writes the field back', () => {
  it('a settings save after a finished move writes no password', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const { result } = await move(keys);
    const store = new SettingsStore(await loadSettings(dir), { sbPassword: new SbPassword(keys, {}, result.carry, result.notice) });
    await store.update({ theme: 'light' });
    await store.update({ streamerBot: { url: 'ws://127.0.0.1:8081/' } });
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
    expect(await readFile(path, 'utf8')).not.toContain(PLAIN);
    expect(store.sbPassword().value()).toBe(PLAIN);
  });

  it('a settings save while the move is UNFINISHED keeps the plain copy (nothing lost); a typed password then ends it', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const { result } = await move(failing(keys, 'set'));
    const store = new SettingsStore(await loadSettings(dir), { sbPassword: new SbPassword(keys, {}, result.carry, result.notice) });
    expect(store.get().streamerBot).not.toHaveProperty('password');
    await store.update({ theme: 'light' });
    expect((await onDisk()).streamerBot.password).toBe(PLAIN);
    await store.update({ streamerBot: { password: OTHER } });
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
    expect((await SecureKeyStore.load(dir)).get(SB_PASSWORD_KEY)).toBe(OTHER);
    expect(store.sbPassword().notice()).toBeNull();
  });

  it('a save after a failed M4 removes the second copy and ends the notice', async () => {
    await olderInstall();
    await chmod(path, 0o444);
    const keys = await SecureKeyStore.load(dir);
    const { result } = await move(keys);
    await chmod(path, 0o666);
    const store = new SettingsStore(await loadSettings(dir), { sbPassword: new SbPassword(keys, {}, result.carry, result.notice) });
    expect(store.sbPassword().notice()).toBe('two-copies');
    await store.update({ theme: 'light' });
    expect((await onDisk()).streamerBot).not.toHaveProperty('password');
    expect(store.sbPassword().notice()).toBeNull();
  });

  it('a refused key store write refuses the whole save: settings.json is not written', async () => {
    await olderInstall('');
    const keys = await SecureKeyStore.load(dir);
    await move(keys);
    const store = new SettingsStore(await loadSettings(dir), { sbPassword: new SbPassword(failing(keys, 'set'), {}) });
    const before = await readFile(path, 'utf8'); // after loadSettings, which writes its own older migrations back
    await expect(store.update({ theme: 'light', streamerBot: { password: OTHER } })).rejects.toThrow(/EPERM/);
    expect(await readFile(path, 'utf8')).toBe(before);
  });
});

describe('M5: a saved value that will not decode is "unreadable", never set', () => {
  it('reads as unreadable, not set, and the public view says so without a value', async () => {
    const first = await SecureKeyStore.load(dir);
    await first.set(SB_PASSWORD_KEY, PLAIN);
    await writeFile(join(dir, 'secrets', 'salt'), Buffer.alloc(16, 9).toString('base64'));
    const live = new SbPassword(await SecureKeyStore.load(dir), {});
    expect(live.state()).toBe('unreadable');
    expect(live.isSet()).toBe(false);
    expect(live.value()).toBe('');
    await olderInstall('');
    const view = publicSettings(await loadSettings(dir), live).streamerBot;
    expect(view).toMatchObject({ passwordSet: false, authState: 'unreadable' });
    expect(view).not.toHaveProperty('password');
  });
});

describe(`${SB_PASSWORD_ENV}: wins over the key store, is reported set, and is never written`, () => {
  it('the env value is the one used; passwordSet is true; neither file ever holds it', async () => {
    await olderInstall();
    const keys = await SecureKeyStore.load(dir);
    const env = { [SB_PASSWORD_ENV]: FROM_ENV };
    const { result } = await move(keys);
    const live = new SbPassword(keys, env, result.carry, result.notice);
    expect(live.value()).toBe(FROM_ENV);
    expect(live.state()).toBe('env');
    expect(live.isSet()).toBe(true);
    const store = new SettingsStore(await loadSettings(dir), { sbPassword: live });
    await store.update({ theme: 'light' });
    expect(await readFile(path, 'utf8')).not.toContain(FROM_ENV);
    const reloaded = await SecureKeyStore.load(dir);
    expect(reloaded.get(SB_PASSWORD_KEY)).toBe(PLAIN);
    expect(reloaded.list()).toEqual([SB_PASSWORD_KEY]);
    expect(publicSettings(store.get(), live).streamerBot).toMatchObject({ passwordSet: true, authState: 'env' });
    expect(live.secretValues()).toEqual(expect.arrayContaining([FROM_ENV, PLAIN]));
  });

  it('an empty env value is not a value: the key store is used', async () => {
    const keys = await SecureKeyStore.load(dir);
    await keys.set(SB_PASSWORD_KEY, PLAIN);
    const live = new SbPassword(keys, { [SB_PASSWORD_ENV]: '' });
    expect(live.value()).toBe(PLAIN);
    expect(live.state()).toBe('set');
  });
});
