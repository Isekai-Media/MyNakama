/** A new persona starts with read aloud on; a saved persona's choices, written or missing, do not
 *  change: a file with no `avatar` stays silent, and a saved `tts` with no `mentions` keeps mentions off. */
import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { READ_ALOUD_SAVED_GAPS } from '@nakama/contracts/avatar';
import { PersonaStore } from './store.js';

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function storeIn(): Promise<{ root: string; store: PersonaStore }> {
  const root = await mkdtemp(join(tmpdir(), 'nakama-store-readaloud-')); dirs.push(root);
  const store = new PersonaStore({ personasDir: root, defaults: () => ({ cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 20 } }) });
  return { root, store };
}

async function saved(root: string, id: string, config: Record<string, unknown>): Promise<void> {
  await mkdir(join(root, id), { recursive: true });
  await writeFile(join(root, id, 'config.json'), JSON.stringify({ id, name: id, ...config }));
}

it('a new persona reads aloud alerts, command replies and mentions, with idle thoughts off', async () => {
  const { store } = await storeIn();
  const created = await store.create({ name: 'Host' });
  expect(created.avatar.tts).toEqual({ enabled: true, alerts: true, commands: true, thoughts: false, mentions: true });
  expect((await store.read('host')).avatar.tts).toEqual(created.avatar.tts);
});

it('a saved file with no avatar stays silent, as before the new default', async () => {
  const { root, store } = await storeIn();
  await saved(root, 'old', { commands: [] });
  expect((await store.read('old')).avatar.tts).toEqual({ ...READ_ALOUD_SAVED_GAPS });
  expect((await store.read('old')).avatar.tts?.enabled).toBe(false);
});

it('a saved tts is read as written: no missing switch is filled from the new default', async () => {
  const { root, store } = await storeIn();
  const off = { enabled: true, alerts: true, commands: true, thoughts: false, mentions: false };
  await saved(root, 'chosen', { avatar: { enabled: true, tts: off } });
  await saved(root, 'gap', { avatar: { enabled: true, tts: { enabled: true, alerts: true } } });
  expect((await store.read('chosen')).avatar.tts).toEqual(off);
  expect((await store.read('gap')).avatar.tts?.mentions).toBeUndefined();
  expect(READ_ALOUD_SAVED_GAPS.mentions).toBe(false);
});
