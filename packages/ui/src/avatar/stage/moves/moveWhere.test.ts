// The move request's contract 4, pure: the zone is a name (a spot, a top, a third, offstage), the activity a phrase.
import { describe, it, expect } from 'vitest';
import { zoneOf, activityOf, thirdOf, thirdCentre, type ZoneInputs } from './moveWhere.ts';

const base: ZoneInputs = { onstage: true, at: { x: 0, z: 0, airborne: false }, travelling: false, metresPerUnit: 1, standingOn: 'ground', surfaceY: 0, spots: [], walkX: [-3, 3] };

describe('the zone', () => {
  it('the ground in thirds, clamped past the edges; no range is the centre', () => {
    expect([-2.5, 0, 2.5, -9, 9].map((x) => thirdOf(x, [-3, 3]))).toEqual(['left', 'centre', 'right', 'left', 'right']);
    expect(thirdOf(1, null)).toBe('centre');
    expect([0, 1, 2].map((i) => thirdOf(thirdCentre(i, [-3, 3]), [-3, 3]))).toEqual(['left', 'centre', 'right']);
  });
  it('a spot within reach on its own surface height; a top by its id; the ground by its third', () => {
    const spots = [{ id: 'facecam_perch', pos: [1.4, 0.5, 0] }, { id: 'play_patch', pos: [0.1, 0, 0.2] }];
    expect(zoneOf({ ...base, spots, at: { x: 0.2, z: 0.1, airborne: false } })).toBe('play_patch');
    expect(zoneOf({ ...base, spots, at: { x: 1.4, z: 0, airborne: false } })).toBe('right'); // under the perch, on the ground
    expect(zoneOf({ ...base, spots, standingOn: 'facecam_top', surfaceY: 0.5, at: { x: 1.4, z: 0, airborne: false } })).toBe('facecam_perch');
    expect(zoneOf({ ...base, spots, standingOn: 'facecam_top', surfaceY: 0.5, at: { x: 1.0, z: 0, airborne: false } })).toBe('facecam_top');
  });
  it('in the air, or on its way, it is over a third; wholly out it is offstage; a surface id that is not a name is never a zone', () => {
    expect(zoneOf({ ...base, standingOn: 'facecam_top', at: { x: 2.5, z: 0, airborne: true } })).toBe('right');
    expect(zoneOf({ ...base, standingOn: 'facecam_top', travelling: true, at: { x: -2.5, z: 0, airborne: false } })).toBe('left');
    expect(zoneOf({ ...base, onstage: false })).toBe('offstage');
    expect(zoneOf({ ...base, standingOn: 'window:0x1f' })).toBe('centre');
  });
});

describe('the activity', () => {
  const a = { mode: 'base', posture: 'stand', reacting: null, maneuver: null, travelling: false };
  it('a reaction, a maneuver, the mode, then travelling, then rest', () => {
    expect(activityOf({ ...a, reacting: 'follow', mode: 'interrupt' })).toBe('reacting to follow');
    expect(activityOf({ ...a, maneuver: 'fly_roll', mode: 'fly' })).toBe('doing fly_roll');
    expect(activityOf({ ...a, mode: 'fly' })).toBe('flying');
    expect(activityOf({ ...a, mode: 'walk' })).toBe('walking');
    expect(activityOf({ ...a, travelling: true })).toBe('travelling');
    expect(activityOf({ ...a, mode: 'rest', posture: 'edge_sit' })).toBe('resting (edge sit)');
    expect(activityOf(a)).toBe('resting');
  });
});
