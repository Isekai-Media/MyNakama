// The clip tour's steps (the studio's showcase reads them): every promoted clip, as a directed move.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion } from '../../companion/behaviour.ts';
import { tourSteps } from './tour.ts';
import { tintAt } from '../look/tint.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3 = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, resting_idle: 8, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5,
  stand_to_lie: 6.4, tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_to_stand: 4, hover: 4,
  stand_to_hover: 2, hover_to_stand: 4, hover_to_fly: 3, fly_to_hover: 3, lie_to_sleep: 8, sleep: 12, sleep_to_lie: 4,
  lie_to_stand: 4, fly_forward: 4, turn_in_place_left_90: 4, turn_in_place_right_90: 4, react_chirp: 4, react_attention: 4,
  walk_turn_left: 0.667, walk_turn_right: 0.667,
}));

describe('tourSteps', () => {
  it('covers every clip the model holds, each step named for its label', () => {
    const steps = tourSteps(D3, HELD);
    const covered = new Set(steps.flatMap((s) => s.covers));
    expect([...HELD.keys()].filter((c) => !covered.has(c))).toEqual([]);
    expect(steps.every((s) => s.label.length > 0)).toBe(true);
  });
});

describe('tintAt (the baked-flat light\'s time-of-day tint)', () => {
  const keys = [{ hour: 0, color: '#7f8fd0' }, { hour: 6, color: '#ffd2a8' }, { hour: 13, color: '#ffffff' }, { hour: 24, color: '#7f8fd0' }];
  it('is each key\'s colour on its hour, blended between, wrapping at midnight; white with no keys', () => {
    expect(tintAt(keys, 6)).toEqual([1, 0xd2 / 255, 0xa8 / 255]);
    expect(tintAt(keys, 13)).toEqual([1, 1, 1]);
    const mid = tintAt(keys, 9.5);
    expect(mid[2]).toBeCloseTo((0xa8 / 255 + 1) / 2, 9);
    expect(tintAt(keys, 24)).toEqual(tintAt(keys, 0));
    expect(tintAt(undefined, 12)).toEqual([1, 1, 1]);
  });
});
