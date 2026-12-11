/** Onboarding runs once: a fresh install needs it, a legacy install never did, done is remembered. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onboardingNeeded, onboardingState } from './onboarding.js';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-onboarding-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('onboardingNeeded', () => {
  it('a fresh install (no profile chosen, never completed) needs it', () => {
    expect(onboardingNeeded({ profile: null })).toBe(true);
  });
  it('a legacy install (a profile, never onboarded) does not', () => {
    expect(onboardingNeeded({ profile: 'streamer' })).toBe(false);
  });
  it('a folder with desktop saved that never completed the first run needs it, so its held companion can hatch (gap 1)', () => {
    expect(onboardingNeeded({ profile: 'desktop' })).toBe(true);
    expect(onboardingNeeded({ profile: 'desktop', onboarding: {} })).toBe(true);
    expect(onboardingNeeded({ profile: 'desktop', onboarding: { completedAt: '2026-10-16T00:00:00.000Z' } })).toBe(false);
  });
  it('a completed onboarding is remembered, whatever the profile', () => {
    expect(onboardingNeeded({ profile: null, onboarding: { completedAt: '2026-10-16T00:00:00.000Z' } })).toBe(false);
  });
  it('the state carries needed and the completion time', () => {
    expect(onboardingState({ profile: null })).toEqual({ needed: true, completedAt: null });
  });
});

describe('SettingsStore.completeOnboarding', () => {
  it('persists the completion and leaves every other setting untouched', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop' });
    const before = structuredClone(store.get());
    await store.completeOnboarding(new Date('2026-10-16T01:02:03.000Z'));
    expect(store.get().onboarding).toEqual({ completedAt: '2026-10-16T01:02:03.000Z' });
    const { onboarding: _o, ...rest } = store.get();
    expect(rest).toEqual(before);
    const onDisk = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
    expect(onDisk.onboarding.completedAt).toBe('2026-10-16T01:02:03.000Z');
  });

  it('the generic settings PUT cannot mark onboarding done', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: null });
    await store.update({ onboarding: { completedAt: 'x' } } as never);
    expect(store.get().onboarding).toBeUndefined();
  });

  it('a completed onboarding survives a reload', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ ...defaultSettings(), dataDir: dir, profile: null, onboarding: { completedAt: '2026-10-16T00:00:00.000Z' } }));
    const loaded = await loadSettings(dir);
    expect(onboardingNeeded(loaded)).toBe(false);
  });
});

describe('onboardingNeeded and the three facts: one test for "first run owed"', () => {
  it('a streamer set up before any first run began is never owed one, off air (profile desktop) included', () => {
    expect(onboardingNeeded({ profile: 'desktop', streamerSetUp: true })).toBe(false);
    expect(onboardingNeeded({ profile: 'desktop', streamerSetUp: true, onboarding: {} })).toBe(false);
  });

  it('a first run that was started and not finished stays owed, set up or not', () => {
    expect(onboardingNeeded({ profile: 'desktop', streamerSetUp: true, onboarding: { startedAt: '2026-12-01T00:00:00.000Z' } })).toBe(true);
    expect(onboardingNeeded({ profile: 'desktop', streamerSetUp: false })).toBe(true);
    expect(onboardingNeeded({ profile: null, streamerSetUp: true })).toBe(true);
  });
});
