/** The profile is data: `streamer` or `desktop`. An install from before profiles reads as
 *  streamer (it keeps everything it runs); a fresh install has none until onboarding asks. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEGACY_PROFILE, NAKAMA_PROFILES, isNakamaProfile, normalizeProfile } from './profile.js';
import { loadSettings } from './load.js';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-profile-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('profile values', () => {
  it('has exactly the two profiles', () => {
    expect(NAKAMA_PROFILES).toEqual(['streamer', 'desktop']);
    expect(isNakamaProfile('desktop')).toBe(true);
    expect(isNakamaProfile('mascot')).toBe(false);
    expect(isNakamaProfile(null)).toBe(false);
  });

  it('reads a missing key as the legacy streamer profile and keeps an explicit "not chosen"', () => {
    expect(LEGACY_PROFILE).toBe('streamer');
    expect(normalizeProfile(undefined)).toBe('streamer');
    expect(normalizeProfile(null)).toBeNull();
    expect(normalizeProfile('desktop')).toBe('desktop');
    expect(normalizeProfile('nonsense')).toBe('streamer');
  });
});

describe('loading the profile', () => {
  it('an existing settings file with no profile reads as streamer', async () => {
    const legacy = { ...defaultSettings(), dataDir: dir };
    await writeFile(join(dir, 'settings.json'), JSON.stringify(legacy), 'utf8');
    expect((await loadSettings(dir)).profile).toBe('streamer');
  });

  it('a fresh install is seeded with no profile, and stays unchosen on the next start', async () => {
    expect((await loadSettings(dir)).profile).toBeNull();
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).profile).toBeNull();
    expect((await loadSettings(dir)).profile).toBeNull();
  });

  it('a saved desktop profile loads as desktop', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ ...defaultSettings(), dataDir: dir, profile: 'desktop' }), 'utf8');
    expect((await loadSettings(dir)).profile).toBe('desktop');
  });
});

describe('SettingsStore.chooseProfile', () => {
  it('persists the choice and leaves every other setting untouched', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: null });
    const before = { ...store.get() };
    await store.chooseProfile('desktop');
    expect(store.get().profile).toBe('desktop');
    const onDisk = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
    expect(onDisk.profile).toBe('desktop');
    const { profile: _a, ...rest } = store.get();
    const { profile: _b, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
  });

  it('refuses anything that is not a profile', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await expect(store.chooseProfile('mascot' as never)).rejects.toThrow('profile');
    expect(store.get().profile).toBe('streamer');
  });

  it('the generic settings PUT cannot change the profile', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
    await store.update({ profile: 'desktop' } as never);
    expect(store.get().profile).toBe('streamer');
  });
});
