/**
 * Pins that a first run interrupted after "Where will your companion live?" is not lost for good.
 *
 * Live (production build, scratch data dir): pick a card and press Continue (PUT /api/profile), then reload the
 * page or close the window before the egg is done. `GET /api/onboarding` now says `{needed:false,completedAt:null}`,
 * the app opens, and the egg, the hatch and the first memory (`memory/first-meeting.md`) never happen. Settings →
 * First run → "Run it again" is the only way back, and nobody is told.
 *
 * Mechanism: `onboardingNeeded` is `!completedAt && profile === null`, and the picker's `PUT /api/profile` is what
 * makes `profile` non-null, so the profile choice alone retires the first run. A legacy install (a profile, no
 * `onboarding` key) must stay unasked, so the cure needs a marker that the first run STARTED (for example the
 * seed or the first `GET /api/onboarding` writing `onboarding.startedAt`, and `needed = no completedAt && (profile
 * null || startedAt)`); this pin names only the behaviour, through the real seed, store and loader.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onboardingNeeded } from './onboarding.js';
import { SettingsStore } from './store.js';
import { loadSettings } from './load.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-onboarding-interrupted-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('an interrupted first run', () => {
  it('RED: after the picker saved the profile but before "Say hello", the first run is still needed', async () => {
    const seed = await loadSettings(dir); // a fresh install: the real seed (profile null)
    expect(onboardingNeeded(seed)).toBe(true);
    const store = new SettingsStore(seed);
    await store.chooseProfile('desktop'); // what the mode step's Continue does
    expect(onboardingNeeded(store.get())).toBe(true);
  });

  it('RED: and it is still needed after the daemon restarts (the settings file is the memory)', async () => {
    const store = new SettingsStore(await loadSettings(dir));
    await store.chooseProfile('streamer');
    expect(onboardingNeeded(await loadSettings(dir))).toBe(true);
  });

  it('green guard: a legacy install (a settings file with no profile key) is never asked', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ port: 3737 }));
    expect(onboardingNeeded(await loadSettings(dir))).toBe(false);
  });

  it('green guard: a completed first run is remembered, across a restart', async () => {
    const store = new SettingsStore(await loadSettings(dir));
    await store.chooseProfile('desktop');
    await store.completeOnboarding(new Date('2026-10-16T01:02:03.000Z'));
    expect(onboardingNeeded(await loadSettings(dir))).toBe(false);
  });
});
