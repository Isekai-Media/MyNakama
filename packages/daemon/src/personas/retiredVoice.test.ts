import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonaStore } from './store.js';
import { MIGRATED_VOICE_ID, RetiredVoiceMigrationError, migrateRetiredVoices } from './retiredVoice.js';
import { VoiceLibraryUnavailable } from '../voice/library.js';

let root: string;
let store: PersonaStore;
const catalog = async () => ({ voices: [{ id: 'azelma' }, { id: 'marius' }] });
const stored = async (id: string) => JSON.parse(await readFile(join(root, id, 'config.json'), 'utf-8'));
const mtime = async (id: string) => (await stat(join(root, id, 'config.json'))).mtimeMs;

async function seed(id: string, voiceId: string): Promise<void> {
  const p = await store.create({ id, name: id });
  await store.update(id, { avatar: { ...p.avatar, voice: { ...p.avatar.voice, enabled: true, provider: 'local', rate: 1.5, voiceId } } });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-retired-voice-'));
  store = new PersonaStore({ personasDir: root, defaults: () => ({ cooldowns: { userSeconds: 0, globalSeconds: 0 } }) as never });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('a stored af_heart becomes azelma, written back once; a second load writes nothing', async () => {
  await seed('tovar', 'af_heart');
  const log = vi.fn();
  const update = vi.spyOn(store, 'update');
  expect(await migrateRetiredVoices({ store, catalog, log })).toEqual([{ persona: 'tovar', from: 'af_heart', to: 'azelma' }]);
  expect(update).toHaveBeenCalledTimes(1);
  expect(log.mock.calls).toEqual([[{ persona: 'tovar', from: 'af_heart', to: 'azelma' }]]);
  const saved = await stored('tovar');
  expect(saved.avatar.voice).toMatchObject({ voiceId: MIGRATED_VOICE_ID, rate: 1.5, provider: 'local', enabled: true });
  const before = await mtime('tovar');
  const reader = vi.fn(catalog);
  expect(await migrateRetiredVoices({ store, catalog: reader, log })).toEqual([]);
  expect(update).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledTimes(1);
  expect(reader).not.toHaveBeenCalled();
  expect(await mtime('tovar')).toBe(before);
});

it('web_* ids migrate too; catalog voices and custom profiles are left alone', async () => {
  await seed('a', 'web_male');
  await seed('b', 'marius');
  await seed('c', 'voice_custom');
  expect(await migrateRetiredVoices({ store, catalog, log: () => {} })).toEqual([{ persona: 'a', from: 'web_male', to: 'azelma' }]);
  expect((await stored('b')).avatar.voice.voiceId).toBe('marius');
  expect((await stored('c')).avatar.voice.voiceId).toBe('voice_custom');
});

it('an unreadable catalog writes nothing and errors', async () => {
  await seed('tovar', 'af_heart');
  const before = await mtime('tovar');
  const update = vi.spyOn(store, 'update');
  const log = vi.fn();
  const broken = async () => { throw new VoiceLibraryUnavailable('missing'); };
  await expect(migrateRetiredVoices({ store, catalog: broken, log })).rejects.toBeInstanceOf(RetiredVoiceMigrationError);
  expect(update).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
  expect((await stored('tovar')).avatar.voice.voiceId).toBe('af_heart');
  expect(await mtime('tovar')).toBe(before);
});

it('a catalog without azelma writes nothing and errors', async () => {
  await seed('tovar', 'af_heart');
  const update = vi.spyOn(store, 'update');
  await expect(migrateRetiredVoices({ store, catalog: async () => ({ voices: [{ id: 'marius' }] }), log: () => {} }))
    .rejects.toThrow('lacks azelma');
  expect(update).not.toHaveBeenCalled();
  expect((await stored('tovar')).avatar.voice.voiceId).toBe('af_heart');
});

it('no retired voice: the catalog is never read', async () => {
  await seed('tovar', 'azelma');
  const reader = vi.fn(catalog);
  expect(await migrateRetiredVoices({ store, catalog: reader, log: () => {} })).toEqual([]);
  expect(reader).not.toHaveBeenCalled();
});
