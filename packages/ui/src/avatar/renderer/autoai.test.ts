import { describe, it, expect } from 'vitest';
import { pickActivity, type Activity } from './autoai.ts';

const sofa: Activity = { id: 'prop:sofa:seat', weight: 4, cooldownMs: 25000 };
const window_: Activity = { id: 'poi:window', weight: 3, cooldownMs: 20000 };
const roam: Activity = { id: 'roam', weight: 1 };

describe('pickActivity', () => {
  it('returns null with no activities', () => {
    expect(pickActivity([], {}, 1000, undefined, () => 0)).toBeNull();
  });

  it('is deterministic for a given rng (low roll → first in pool)', () => {
    expect(pickActivity([sofa, window_, roam], {}, 1000, undefined, () => 0)).toBe(sofa);
  });

  it('weights purposeful activities above roam', () => {
    // weights 4 + 3 + 1 = 8; rng 0.9 → roll 7.2 → skip sofa(4)+window(3)=7 → land roam
    expect(pickActivity([sofa, window_, roam], {}, 1000, undefined, () => 0.9)).toBe(roam);
  });

  it('excludes an activity still on cooldown', () => {
    const lastUsed = { 'prop:sofa:seat': 1000 }; // used at t=1000, 25s cooldown
    // at t=1000+10000 the sofa is still cooling down → only window + roam eligible
    const pick = pickActivity([sofa, window_, roam], lastUsed, 11000, undefined, () => 0);
    expect(pick).toBe(window_); // first eligible at low roll
  });

  it('relaxes the cooldown filter when everything is on cooldown (always acts)', () => {
    const lastUsed = { 'prop:sofa:seat': 1000, 'poi:window': 1000, roam: 1000 };
    const pick = pickActivity([sofa, window_, roam], lastUsed, 1500, undefined, () => 0);
    expect(pick).not.toBeNull(); // didn't freeze — picked something despite all on cooldown
  });

  it('avoids immediately repeating the last activity', () => {
    const pick = pickActivity([sofa, window_], {}, 1000, 'prop:sofa:seat', () => 0);
    expect(pick).toBe(window_);
  });
});
