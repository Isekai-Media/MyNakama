import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-canary-proof-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
it('never seeds proof and refuses public settings self-certification', async () => {
  const store = new SettingsStore(await loadSettings(dir));
  expect(store.get().cliProofs).toBeUndefined();
  await store.update({ cliProofs: { claude: 'forged' } } as never);
  expect(store.get().cliProofs).toBeUndefined();
});
it('persists successful proof across reload without losing concurrent settings changes', async () => {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  await Promise.all([store.proveCli('claude', '2.1.287', () => true), store.update({ theme: 'light' })]);
  const restored = await loadSettings(dir);
  expect(restored.cliProofs).toEqual({ claude: '2.1.287' });
  expect(restored.theme).toBe('light');
  expect(restored.streamerBot.sendAsBot).toBe(true); // the default since 2026-12-01
});
it('rolls back a session invalidated during persistence and stays usable', async () => {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  let calls = 0;
  await expect(store.proveCli('claude', '2.1.287', () => ++calls === 1)).rejects.toThrow('session changed');
  expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).cliProofs).toBeUndefined();
  expect(store.get().cliProofs).toBeUndefined();
  await store.update({ theme: 'light' });
  expect(store.get().theme).toBe('light');
});
it('withdraws one CLI\'s proof durably and leaves the others', async () => {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  await store.proveCli('claude', '2.1.322', () => true);
  await store.proveCli('codex', 'codex-cli 0.167.0', () => true);
  await store.revokeCliProof('codex');
  expect(store.get().cliProofs).toEqual({ claude: '2.1.322' });
  expect((await loadSettings(dir)).cliProofs).toEqual({ claude: '2.1.322' });
  await store.revokeCliProof('never-proven');
  expect(store.get().cliProofs).toEqual({ claude: '2.1.322' });
});
