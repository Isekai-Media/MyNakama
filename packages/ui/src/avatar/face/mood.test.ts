import { describe, it, expect } from 'vitest';
import {
  pickMood,
  approach,
  stepMood,
  biasForActivity,
  initMood,
  type MoodChoice,
  type MoodState,
} from './mood.ts';

const PAL: MoodChoice[] = [
  { emotion: 'neutral', weight: 3, intensity: 0.0, holdMs: [6000, 12000] },
  { emotion: 'relaxed', weight: 3, intensity: 0.45, holdMs: [8000, 16000] },
  { emotion: 'happy', weight: 2, intensity: 0.4, holdMs: [5000, 10000] },
];

describe('pickMood', () => {
  it('returns null on an empty palette', () => {
    expect(pickMood([], undefined, () => 0)).toBeNull();
  });

  it('is deterministic for a given rng (low roll → first in pool)', () => {
    expect(pickMood(PAL, undefined, () => 0)?.emotion).toBe('neutral');
  });

  it('weights by likelihood (high roll → later in pool)', () => {
    // 3 + 3 + 2 = 8; rng 0.9 → roll 7.2 → skip neutral(3)+relaxed(3)=6 → land happy
    expect(pickMood(PAL, undefined, () => 0.9)?.emotion).toBe('happy');
  });

  it('avoids immediately repeating the last emotion', () => {
    expect(pickMood(PAL, 'neutral', () => 0)?.emotion).not.toBe('neutral');
  });
});

describe('approach', () => {
  it('eases toward a higher target without overshooting', () => {
    expect(approach(0, 1, 0.1, 2.5)).toBeCloseTo(0.25);
    expect(approach(0.9, 1, 1, 2.5)).toBe(1); // would overshoot → clamps to target
  });

  it('eases down toward a lower target', () => {
    expect(approach(0.5, 0, 0.1, 2.5)).toBeCloseTo(0.25);
  });

  it('clamps to 0..1', () => {
    expect(approach(1, 5, 1, 2.5)).toBe(1);
    expect(approach(0, -5, 1, 2.5)).toBe(0);
  });
});

describe('stepMood', () => {
  it('starts neutral at weight 0', () => {
    const s = initMood(0);
    expect(s.current).toBe('neutral');
    expect(s.weight).toBe(0);
  });

  it('picks a mood off the zero-weight neutral start and eases the new weight up', () => {
    const s = initMood(0);
    // pickMood excludes the current 'neutral' → relaxed; weight is already 0 so it swaps in immediately
    let out = stepMood(s, 1000, 0.1, PAL, () => 0);
    expect(s.current).toBe('relaxed');
    expect(s.target).toBeCloseTo(0.45);
    expect(out.weight).toBe(0);

    // held (now < holdUntil) → no re-pick; ease the weight toward 0.45
    out = stepMood(s, 1001, 0.1, PAL, () => 0);
    expect(out.weight).toBeCloseTo(0.25);
    out = stepMood(s, 1002, 0.1, PAL, () => 0);
    expect(out.weight).toBeCloseTo(0.45); // reached target, clamped
  });

  it('fades the current emotion out before swapping to a different one (no cross-blend)', () => {
    const s: MoodState = { current: 'relaxed', weight: 0.45, target: 0.45, holdUntil: 0, pending: null };
    // pickMood(PAL, 'relaxed', 0.9) excludes relaxed → [neutral, happy]; high roll → happy
    stepMood(s, 100, 0.05, PAL, () => 0.9);
    expect(s.pending?.emotion).toBe('happy'); // queued
    expect(s.target).toBe(0); // fading the current (relaxed) out
    expect(s.current).toBe('relaxed'); // not swapped yet

    for (let t = 0; t < 50 && s.pending != null; t++) stepMood(s, 200 + t, 0.1, PAL, () => 0.9);
    expect(s.current).toBe('happy'); // swapped only after the fade-out completed
    expect(s.target).toBeCloseTo(0.4);
  });
});

describe('biasForActivity', () => {
  it('returns the SAME palette for an unknown / idle activity', () => {
    expect(biasForActivity(PAL, 'roam')).toBe(PAL);
    expect(biasForActivity(PAL, undefined)).toBe(PAL);
  });

  it('boosts relaxed for a seat/sit activity', () => {
    const out = biasForActivity(PAL, 'prop:sofa:seat');
    const relaxed = out.find((c) => c.emotion === 'relaxed')!;
    const base = PAL.find((c) => c.emotion === 'relaxed')!;
    expect(relaxed.weight).toBeGreaterThan(base.weight);
  });

  it('adds a curious (surprised) bias for a POI even when absent from the palette', () => {
    const out = biasForActivity(PAL, 'poi:window'); // PAL has no 'surprised'
    expect(out.some((c) => c.emotion === 'surprised')).toBe(true);
  });
});
