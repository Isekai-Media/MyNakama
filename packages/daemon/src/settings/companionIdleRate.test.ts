// The idle canvas: the idle rate is a setting, not a constant. Saved as a companion preference (null = the
// profile decides: 15 at a desk, off on a stream, where a tail drawn at 15 would be sent to viewers at 60), validated like
// the frame cap, and sent to every renderer resolved, on the `companionPrefs` command.
import { describe, expect, it } from 'vitest';
import { COMPANION_IDLE_RATES, DEFAULT_COMPANION_PREFS, IDLE_RATE_OFF, isIdleRate, resolveIdleRate } from '@nakama/contracts/settings';
import { companionPrefsCommand, normalizeCompanionPrefs, patchCompanionPrefs } from './companionPrefs.js';

describe('the idle rate setting', () => {
  it('is unset by default, and the profile decides: 15 at a desk, off on a stream and before a profile is chosen', () => {
    expect(DEFAULT_COMPANION_PREFS.idleRate).toBeNull();
    expect(resolveIdleRate(null, 'desktop')).toBe(15);
    expect(resolveIdleRate(null, 'streamer')).toBe(IDLE_RATE_OFF);
    expect(resolveIdleRate(null, null)).toBe(IDLE_RATE_OFF);
  });
  it('a chosen rate wins over the profile, off included', () => {
    expect(resolveIdleRate(20, 'streamer')).toBe(20);
    expect(resolveIdleRate(IDLE_RATE_OFF, 'desktop')).toBe(IDLE_RATE_OFF);
  });
  it('only the listed rates are rates', () => {
    for (const ok of COMPANION_IDLE_RATES) expect(isIdleRate(ok)).toBe(true);
    for (const bad of [-1, 7, 60, 14.5, '15', null, undefined, Number.NaN]) expect(isIdleRate(bad)).toBe(false);
  });
  it('a saved value that is no rate reads as unset', () => {
    expect(normalizeCompanionPrefs({ idleRate: 15 }).idleRate).toBe(15);
    expect(normalizeCompanionPrefs({ idleRate: IDLE_RATE_OFF }).idleRate).toBe(IDLE_RATE_OFF);
    expect(normalizeCompanionPrefs({ idleRate: 999 }).idleRate).toBeNull();
    expect(normalizeCompanionPrefs({}).idleRate).toBeNull();
  });
  it('a patch saves a rate, gives it back to the profile with null, and refuses anything else with a 400', () => {
    const p = patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { idleRate: 20 });
    expect(p.idleRate).toBe(20);
    expect(patchCompanionPrefs(p, { idleRate: null }).idleRate).toBeNull();
    expect(patchCompanionPrefs(p, { size: 1.2 }).idleRate).toBe(20);
    expect(() => patchCompanionPrefs(p, { idleRate: 17 as never })).toThrow(/idleRate/);
  });
  it('every renderer is sent the resolved rate', () => {
    expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, 'desktop').idleRate).toBe(15);
    expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, 'streamer').idleRate).toBe(IDLE_RATE_OFF);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, idleRate: 10 }, 'streamer').idleRate).toBe(10);
  });
});
