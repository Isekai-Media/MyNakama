/** The OBS connection from Settings: the port in settings.json, the password only in the secure key
 *  store (encrypted, never in settings, never returned). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { SecureKeyStore } from '../../core/secureKeyStore.js';
import { OBS_DEFAULT_PORT, OBS_PASSWORD_KEY, obsSetup } from './obsSetup.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-obs-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function setup(check = vi.fn(async () => ({ state: 'missing' as const }))) {
  const settings = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
  const keys = await SecureKeyStore.load(dir);
  return { settings, keys, check, obs: obsSetup({ settings, keys, overlayUrl: 'http://127.0.0.1:3737/overlay/avatar', check }) };
}

it('OBS\'s own default port until the user sets one', async () => {
  const { obs } = await setup();
  expect(OBS_DEFAULT_PORT).toBe(4455);
  expect(obs.port()).toBe(4455);
  await obs.savePort(4460);
  expect(obs.port()).toBe(4460);
});

it('the password lives only in the secure key store, encrypted', async () => {
  const { obs, settings } = await setup();
  expect(obs.passwordSet()).toBe(false);
  await obs.savePassword('hunter2-obs');
  expect(obs.passwordSet()).toBe(true);
  expect(JSON.stringify(settings.get())).not.toContain('hunter2-obs');
  expect(await readFile(join(dir, 'secrets', 'keys.json'), 'utf8')).not.toContain('hunter2-obs');
  await obs.savePassword(null);
  expect(obs.passwordSet()).toBe(false);
});

it('a check looks at OBS on the saved port with the saved password and our overlay link', async () => {
  const { obs, check, keys } = await setup();
  await obs.savePort(4461);
  await obs.savePassword('pw');
  await obs.check();
  expect(check).toHaveBeenCalledWith({ url: 'ws://127.0.0.1:4461', password: 'pw', overlayUrl: 'http://127.0.0.1:3737/overlay/avatar' });
  expect(keys.list()).toEqual([OBS_PASSWORD_KEY]);
});
