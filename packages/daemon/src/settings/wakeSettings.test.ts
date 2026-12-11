/**
 * The wake settings and the audio devices in the settings store (the wake word design, 2026-12-01,
 * §E). Wake mode is off by default. A patch's `conversation.wake` replaces the whole object, validated by
 * `WAKE_LIMITS` (400 when it breaks one). `audio`: an absent side is kept, a null side goes back to the default.
 * RED FIRST: on 2550b2c2 the store takes any `wake` unchecked and drops `audio`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WAKE_LIMITS } from '@nakama/contracts/settings';
import { SettingsStore, WAKE_HEARD_AS_PERSONAS_MAX } from './store.js';
import { defaultSettings } from './defaults.js';
import type { NakamaSettings } from './types.js';

let dir: string;
let store: SettingsStore;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-wake-settings-'));
  store = new SettingsStore({ ...defaultSettings(), dataDir: dir } as NakamaSettings);
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const onDisk = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')) as NakamaSettings;
const rejects400 = async (patch: unknown) => {
  await expect(store.update(patch as never)).rejects.toMatchObject({ statusCode: 400 });
};

describe('conversation.wake', () => {
  it('is off by default', () => {
    expect(store.get().conversation.wake?.on ?? false).toBe(false);
  });

  it('RED: a valid wake is stored lowercased, trimmed and deduped, and saved', async () => {
    await store.update({ conversation: { wake: { on: true, words: ['  Hey ', 'WAKE   up', 'hey'], general: { bot: false }, heardAs: { yuna: [' Una ', 'yoona'] } } } } as never);
    const want = { on: true, words: ['hey', 'wake up'], general: { bot: false }, heardAs: { yuna: ['una', 'yoona'] } };
    expect(store.get().conversation.wake).toEqual(want);
    expect((await onDisk()).conversation.wake).toEqual(want);
  });

  it('RED: a patch\'s wake replaces the whole object', async () => {
    await store.update({ conversation: { wake: { on: true, words: ['yo'] } } } as never);
    await store.update({ conversation: { wake: { on: false } } } as never);
    expect(store.get().conversation.wake).toEqual({ on: false });
  });

  it('RED: a patch with no wake keeps the stored one', async () => {
    await store.update({ conversation: { wake: { on: true } } } as never);
    await store.update({ conversation: { fillerAcks: true } });
    expect(store.get().conversation.wake).toEqual({ on: true });
  });

  it('RED: every WAKE_LIMITS breach and every bad shape is a 400, and nothing is written', async () => {
    const tooMany = Array.from({ length: WAKE_LIMITS.words + 1 }, (_, i) => `word${i}`);
    const longPhrase = Array.from({ length: WAKE_LIMITS.wordsPerPhrase + 1 }, () => 'hey').join(' ');
    const tooManyHeard = Array.from({ length: WAKE_LIMITS.heardAsPerPersona + 1 }, (_, i) => `una${i}`);
    for (const wake of [
      { on: 'yes' }, { words: tooMany }, { words: [longPhrase] }, { words: [''] }, { words: ['   '] }, { words: [7] }, { words: 'hey' },
      { general: { robot: true } }, { general: { bot: 'no' } }, { heardAs: { yuna: tooManyHeard } }, { heardAs: { yuna: 'una' } },
      { heardAs: { yuna: [''] } }, { heardAs: { yuna: ['x'.repeat(200)] } }, { words: ['x'.repeat(200)] }, 'on', [true],
    ]) await rejects400({ conversation: { wake } });
    expect(store.get().conversation.wake?.on ?? false).toBe(false);
  });
});

describe('audio', () => {
  const MIC = { id: 'abc123', label: 'Shure MV7 (USB)' }, SPK = { id: 'def456', label: 'Headphones' };

  it('RED: the store accepts both sides and saves them', async () => {
    await store.update({ audio: { input: MIC, output: SPK } });
    expect(store.get().audio).toEqual({ input: MIC, output: SPK });
    expect((await onDisk()).audio).toEqual({ input: MIC, output: SPK });
  });

  it('RED: an absent side is kept, a null side goes back to the system default', async () => {
    await store.update({ audio: { input: MIC, output: SPK } });
    await store.update({ audio: { output: null } });
    expect(store.get().audio).toEqual({ input: MIC });
    await store.update({ audio: {} });
    expect(store.get().audio).toEqual({ input: MIC });
  });

  it('RED: a bad device choice is a 400', async () => {
    for (const audio of [{ input: { id: 5, label: 'x' } }, { input: { id: 'a' } }, { output: 'default' }, { input: { id: 'a', label: 'x'.repeat(1_000) } }, 'mic'])
      await rejects400({ audio });
    expect(store.get().audio).toBeUndefined();
  });
});

describe('W8 and W9: the wake words count as the gate counts them, and heardAs keys are persona ids', () => {
  it('RED W8: a wake word with no word in it, or more than wordsPerPhrase words by the gate\'s count, is a 400', async () => {
    for (const words of [['!!!'], ['a-b-c-d-e-f'], ['hey', '...']]) await rejects400({ conversation: { wake: { words } } });
    for (const heardAs of [{ yuna: ['???'] }, { yuna: ['u.n.a.x'] }]) await rejects400({ conversation: { wake: { heardAs } } });
    expect(store.get().conversation.wake?.words ?? store.get().conversation.wake?.heardAs).toBeUndefined();
  });

  it('W8: a word with an inner apostrophe is one word, and punctuation beside words still counts the words', async () => {
    await store.update({ conversation: { wake: { words: ["don't stop", 'hey!'] } } } as never);
    expect(store.get().conversation.wake?.words).toEqual(["don't stop", 'hey!']);
  });

  it('RED W9: a heardAs key that is not a persona id, or more than WAKE_HEARD_AS_PERSONAS_MAX keys, is a 400', async () => {
    const many = Object.fromEntries(Array.from({ length: WAKE_HEARD_AS_PERSONAS_MAX + 1 }, (_, i) => [`p${i}`, ['una']]));
    for (const heardAs of [{ 'a b': ['una'] }, { ['x'.repeat(200)]: ['una'] }, { '': ['una'] }, { '-yuna': ['una'] }, many]) {
      await rejects400({ conversation: { wake: { heardAs } } });
    }
    await rejects400({ conversation: { wake: JSON.parse('{"heardAs":{"__proto__":["x"]}}') } });
    expect(store.get().conversation.wake?.words ?? store.get().conversation.wake?.heardAs).toBeUndefined();
  });

  it('W9: the stored heardAs has no prototype trick in it: the keys given, as own data', async () => {
    const many = Object.fromEntries(Array.from({ length: WAKE_HEARD_AS_PERSONAS_MAX }, (_, i) => [`p${i}`, ['una']]));
    await store.update({ conversation: { wake: { heardAs: many } } } as never);
    expect(Object.keys(store.get().conversation.wake!.heardAs!)).toHaveLength(WAKE_HEARD_AS_PERSONAS_MAX);
    expect(Object.getPrototypeOf(store.get().conversation.wake!.heardAs!)).toBe(Object.prototype);
  });
});
