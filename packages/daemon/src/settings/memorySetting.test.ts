/** The memory store's setting: saving is on by default; only `setMemory` writes it, never the generic patch. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { memorySaving } from '../memory/record/location.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-settings-memory-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const onDisk = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')) as { memory?: unknown };

it('saving is on by default, and on for a settings file from before the switch existed', () => {
  expect(defaultSettings().memory).toEqual({ save: true });
  expect(memorySaving(defaultSettings())).toBe(true);
  const older = { ...defaultSettings(), dataDir: dir };
  delete older.memory;
  expect(memorySaving(new SettingsStore(older).get())).toBe(true);
});

it('off is saved to disk and read back; the location is kept when the switch changes, and private is never unset by it', async () => {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  await store.setMemory({ save: false });
  expect(store.get().memory).toEqual({ save: false });
  expect((await onDisk()).memory).toEqual({ save: false });
  await store.setMemory({ private: true });
  expect(store.get().memory).toEqual({ save: false, private: true });
  await store.setMemory({ save: true });
  expect((await onDisk()).memory).toEqual({ save: true, private: true });
});

it('a value that is not true or false is refused, and the generic patch cannot set it', async () => {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  await expect(store.setMemory({ save: 'no' as never })).rejects.toMatchObject({ statusCode: 400 });
  await store.update({ memory: { save: false } } as never).catch(() => undefined);
  expect(memorySaving(store.get())).toBe(true);
});
