// Follow-through (the upgrade note's rank 5, 2026-11-02): when the body stops dead (a turn ends, a stop lands, a
// landing completes) the head, the tail and the wing tips carry on a little, overshoot once and settle. The pure layer
// and its spec (turnFeel.ts); the actor puts it on the bones.
import { describe, it, expect } from 'vitest';
import { FollowThrough, FOLLOW_THROUGH_CHANNELS, type FollowThroughPose, type FollowThroughSample } from './followThrough.ts';
import { FOLLOW_THROUGH, followThroughFor, validateFollowThrough, validateTurnFeel, type FollowThroughSpec } from './turnFeel.ts';
import type { TurningSpec } from '../behaviour.ts';

const DEG = Math.PI / 180;
const S = FOLLOW_THROUGH;

/** Run a scripted motion at `fps`: each phase holds its sample for its seconds. Returns every frame's pose. */
function run(phases: Array<[seconds: number, s: Partial<FollowThroughSample>]>, fps = 60, spec: FollowThroughSpec = S, ft = new FollowThrough(spec)): FollowThroughPose[] {
  const out: FollowThroughPose[] = [];
  const dt = 1 / fps;
  for (const [seconds, s] of phases) {
    const n = Math.round(seconds * fps);
    for (let i = 0; i < n; i++) out.push({ ...ft.update({ dt, omega: 0, speed: 0, airborne: false, owns: [], ...s }) });
  }
  return out;
}
const series = (poses: FollowThroughPose[], k: keyof FollowThroughPose) => poses.map((p) => p[k] / DEG);
const peak = (xs: number[]) => xs.reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m), 0);
const allZero = (poses: FollowThroughPose[]) => poses.every((p) => FOLLOW_THROUGH_CHANNELS.every((k) => p[k] === 0));

describe('at rest and in steady motion it adds exactly nothing', () => {
  it('standing, a steady turn, steady travel and steady flight are all exactly 0', () => {
    expect(allZero(run([[2, {}]]))).toBe(true);
    expect(allZero(run([[2, { omega: 90 * DEG }]]))).toBe(true);
    expect(allZero(run([[2, { speed: 0.24 }]]))).toBe(true);
    expect(allZero(run([[2, { speed: 0.6, airborne: true }]]))).toBe(true);
  });
  it('drives only the head, the tail and the wing tips (no body, leg or foot channel exists)', () => {
    expect([...FOLLOW_THROUGH_CHANNELS].sort()).toEqual(['headPitch', 'headYaw', 'tailPitch', 'tailYaw', 'wingTipPitch', 'wingTipYaw']);
  });
});

describe('a turn ends: the head, tail and wing tips carry on into the turn, overshoot once and settle', () => {
  const after = (omegaDeg: number, fps = 60) => run([[1, { omega: omegaDeg * DEG }], [2.5, {}]], fps).slice(fps);
  it('a full-rate left turn: each region peaks at its kick, toward the turn, then swings back once, then is exactly 0', () => {
    const poses = after(90);
    for (const [k, kick] of [['headYaw', S.turnEnd.yaw.headDeg], ['tailYaw', S.turnEnd.yaw.tailDeg], ['wingTipYaw', S.turnEnd.yaw.wingTipDeg]] as const) {
      const xs = series(poses, k);
      expect(Math.abs(xs[0]!)).toBeLessThan(kick * 0.25); // no pop: it starts from rest
      expect(peak(xs)).toBeGreaterThan(kick * 0.85);
      expect(peak(xs)).toBeLessThan(kick * 1.1);
      const back = Math.min(...xs);
      expect(back).toBeLessThan(-kick * 0.05); // the overshoot back
      expect(back).toBeGreaterThan(-kick * 0.4);
      expect(xs.at(-1)).toBe(0); // settled exactly
    }
    expect(series(poses, 'headPitch').every((x) => x === 0)).toBe(true); // a turn end is yaw only
  });
  it('a right turn mirrors it', () => {
    expect(peak(series(after(-90), 'headYaw'))).toBeCloseTo(-peak(series(after(90), 'headYaw')), 9);
  });
  it('scales with the turn rate below full, and a slow turn gives nothing', () => {
    expect(peak(series(after(45), 'tailYaw'))).toBeCloseTo(peak(series(after(90), 'tailYaw')) / 2, 6);
    expect(peak(series(after(180), 'tailYaw'))).toBeCloseTo(peak(series(after(90), 'tailYaw')), 9);
    expect(allZero(after(S.turnEnd.minDegPerSecond - 5))).toBe(true);
  });
  it('a one-frame dip in the turn rate is not an end (the end holds endHoldSeconds)', () => {
    expect(allZero(run([[1, { omega: 90 * DEG }], [1 / 60, {}], [1, { omega: 90 * DEG }]]))).toBe(true);
  });
  it('a held frame (a turn clip handing its yaw to the heading: no motion measured) is neither an end nor a landing, even at 10 fps', () => {
    expect(allZero(run([[1, { omega: 90 * DEG }], [0.1, { held: true }], [1, { omega: 90 * DEG }]], 10))).toBe(true);
    expect(allZero(run([[1, { speed: 0.24 }], [0.1, { held: true }], [1, { speed: 0.24 }]], 10))).toBe(true);
    expect(allZero(run([[1, { airborne: true }], [0.1, { held: true }], [1, { airborne: true }]], 10))).toBe(true);
  });
  it('the frame rate does not change the motion (30, 60 and 144 fps peak within 3%)', () => {
    const p60 = peak(series(after(90, 60), 'headYaw'));
    for (const fps of [30, 144]) expect(Math.abs(peak(series(after(90, fps), 'headYaw')) / p60 - 1)).toBeLessThan(0.03);
  });
});

describe('a stop lands and a landing completes: the momentum carries the head and tail on', () => {
  it('a stop from the walk gait: the head dips and the tail tip lifts (nose down), at the kicks, then settles to 0', () => {
    const poses = run([[1, { speed: 0.24 }], [2.5, {}]]).slice(60);
    expect(peak(series(poses, 'headPitch'))).toBeCloseTo(S.stop.pitch.headDeg, 0);
    expect(peak(series(poses, 'tailPitch'))).toBeCloseTo(S.stop.pitch.tailDeg, 0);
    expect(series(poses, 'headYaw').every((x) => x === 0)).toBe(true);
    expect(allZero(poses.slice(-1))).toBe(true);
  });
  it('a creep is no stop', () => {
    expect(allZero(run([[1, { speed: S.stop.minUnitsPerSecond / 2 }], [1, {}]]))).toBe(true);
  });
  it('touching down: the head dips and the tail tip drops, then settles to 0', () => {
    const poses = run([[1, { airborne: true }], [2.5, {}]]).slice(60);
    expect(peak(series(poses, 'headPitch'))).toBeCloseTo(S.landing.pitch.headDeg, 0);
    expect(peak(series(poses, 'tailPitch'))).toBeCloseTo(S.landing.pitch.tailDeg, 0);
    expect(allZero(poses.slice(-1))).toBe(true);
  });
  it('a take-off is no landing', () => {
    expect(allZero(run([[1, {}], [1, { airborne: true }]]))).toBe(true);
  });
  it('events stack but every region stays inside its cap', () => {
    const poses = run([[1, { airborne: true, speed: 0.6 }], [0.1, { speed: 0.6 }], [2, {}]]);
    expect(Math.max(...series(poses, 'tailPitch').map(Math.abs))).toBeLessThanOrEqual(S.maxDeg.tailDeg + 1e-9);
    expect(Math.max(...series(poses, 'wingTipPitch').map(Math.abs))).toBeLessThanOrEqual(S.maxDeg.wingTipDeg + 1e-9);
  });
});

describe('it yields to a clip that owns a region', () => {
  it('the head owned: the head fades to exactly 0 inside yieldSeconds while the tail moves on; released, it returns', () => {
    const ft = new FollowThrough(S);
    run([[1, { omega: 90 * DEG }], [0.1, {}]], 60, S, ft);
    const owned = run([[S.yieldSeconds + 0.05, { owns: ['head'] }]], 60, S, ft);
    expect(owned.at(-1)!.headYaw).toBe(0);
    expect(owned.at(-1)!.tailYaw).not.toBe(0);
    run([[1, { omega: -90 * DEG, owns: ['head'] }], [0.1, { owns: ['head'] }]], 60, S, ft);
    const back = run([[0.6, {}]], 60, S, ft);
    expect(Math.abs(peak(series(back, 'headYaw')))).toBeGreaterThan(0.5);
  });
  it('ruling R-A: while an authored maneuver owns the body attitude, every region fades to exactly 0, and comes back after', () => {
    const ft = new FollowThrough(S);
    run([[1, { omega: 90 * DEG }], [0.08, {}]], 60, S, ft);
    const owned = run([[S.yieldSeconds + 0.05, { attitudeOwned: true }]], 60, S, ft);
    expect(allZero(owned.slice(-1))).toBe(true);
    expect(Math.abs(owned[0]!.tailYaw)).toBeGreaterThan(0); // a fade, not a cut
    const back = run([[0.15, {}]], 60, S, ft);
    expect(back.some((p) => p.tailYaw !== 0)).toBe(true);
  });
  it('wings owned: the wing tips are still; tail owned: the tail is still', () => {
    const w = run([[1, { omega: 90 * DEG, owns: ['wings', 'tail'] }], [2, { owns: ['wings', 'tail'] }]]);
    expect(series(w, 'wingTipYaw').every((x) => x === 0)).toBe(true);
    expect(series(w, 'tailYaw').every((x) => x === 0)).toBe(true);
    expect(series(w, 'headYaw').some((x) => x !== 0)).toBe(true);
  });
});

describe('the spec (turnFeel.ts): named defaults, a species override, a validator', () => {
  it('the defaults are valid and frozen', () => {
    expect(validateFollowThrough(S)).toEqual([]);
    expect(Object.isFrozen(S.turnEnd.yaw)).toBe(true);
  });
  it('a card override merges over the defaults, key by key', () => {
    const f = followThroughFor({ followThrough: { frequencyHz: 2, turnEnd: { yaw: { tailDeg: 10 } } } } as unknown as TurningSpec);
    expect(f.frequencyHz).toBe(2);
    expect(f.turnEnd.yaw).toEqual({ ...S.turnEnd.yaw, tailDeg: 10 });
    expect(f.turnEnd.minDegPerSecond).toBe(S.turnEnd.minDegPerSecond);
    expect(followThroughFor({} as TurningSpec)).toBe(S);
  });
  it('refuses a spring that never settles, a wing tip past the silhouette, an end above its start, an unknown region', () => {
    expect(validateFollowThrough({ dampingRatio: 1 }).length).toBeGreaterThan(0);
    expect(validateFollowThrough({ maxDeg: { wingTipDeg: 6 } }).length).toBeGreaterThan(0);
    expect(validateFollowThrough({ turnEnd: { endDegPerSecond: 40 } }).length).toBeGreaterThan(0);
    expect(validateFollowThrough({ stop: { pitch: { legDeg: 2 } } }).length).toBeGreaterThan(0);
    expect(validateTurnFeel({ followThrough: { frequencyHz: -1 } }).length).toBeGreaterThan(0);
  });
});
