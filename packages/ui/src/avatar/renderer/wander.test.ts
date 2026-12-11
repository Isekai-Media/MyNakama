import { describe, it, expect } from 'vitest';
import { pickDestination, nextDwellMs, type WanderCandidate } from './wander.ts';

const roam: WanderCandidate = { kind: 'roam', x: 1, z: 0 };
const poiA: WanderCandidate = { kind: 'poi', x: 2, z: 0, ref: 'poi:a', clip: 'look' };
const propB: WanderCandidate = { kind: 'prop', x: 3, z: 0, ref: 'prop:b:seat', clip: 'sit_down' };

describe('pickDestination', () => {
  it('returns null with no candidates', () => {
    expect(pickDestination([], undefined, () => 0)).toBeNull();
  });

  it('is deterministic for a given rng (low roll → first in pool)', () => {
    expect(pickDestination([roam, poiA], undefined, () => 0)).toBe(roam);
  });

  it('weights POIs/props above roam (a mid roll lands on the weighted candidate)', () => {
    // weights roam 1 + poi 3 = total 4; rng 0.5 → roll 2 → skip roam(1) → land poi
    expect(pickDestination([roam, poiA], undefined, () => 0.5)).toBe(poiA);
  });

  it('avoids immediately repeating the last ref when an alternative exists', () => {
    expect(pickDestination([poiA, propB], 'poi:a', () => 0)).toBe(propB);
  });

  it('still returns the last ref when it is the only candidate', () => {
    expect(pickDestination([poiA], 'poi:a', () => 0)).toBe(poiA);
  });
});

describe('nextDwellMs', () => {
  it('returns a short dwell on the common path', () => {
    const ms = nextDwellMs(() => 0.5, { minMs: 7000, maxMs: 15000, longChance: 0.18, longMaxMs: 28000 });
    expect(ms).toBeGreaterThanOrEqual(7000);
    expect(ms).toBeLessThanOrEqual(15000);
  });

  it('takes the long-settle branch when the first roll is below longChance', () => {
    const seq = [0.0, 0.5]; // #1 < longChance → long branch; #2 → mid of [max, longMax]
    let i = 0;
    const ms = nextDwellMs(() => seq[i++]!, { minMs: 7000, maxMs: 15000, longChance: 0.18, longMaxMs: 28000 });
    expect(ms).toBeGreaterThan(15000);
    expect(ms).toBeLessThanOrEqual(28000);
  });
});
