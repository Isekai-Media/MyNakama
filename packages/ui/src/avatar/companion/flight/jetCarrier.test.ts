import { describe, expect, expectTypeOf, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { MANEUVER_CLIPS, brakeJet, checkJet, jetAt, jetCandidates, jetNose, jetPivotOffset, planJet, type JetMotion } from './jetCarrier.ts';
import type { Flight } from './flight.ts';
import { SolidField } from '../solids.ts';
import type { StageFrame } from '../../stage/space/frame.ts';
import type { ManeuverClip } from '@nakama/contracts/avatar';

// Compiles only while `MANEUVER_CLIPS` names every maneuver the contract declares (type-only; pnpm typecheck is the gate).
expectTypeOf<Exclude<ManeuverClip, (typeof MANEUVER_CLIPS)[number]>>().toBeNever();

const frame = { distance: 10, cameraY: 1, fovDeg: 60, sizePx: { widthPx: 1920, heightPx: 1080 }, pxPerUnit: 100, ceilingPx: 0 } as StageFrame;
const motion = (flip = false): JetMotion => ({
  clip: flip ? 'fly_flip' : 'fly_roll', duration: 4, body: { center: { x: 0, y: 0.7, z: 0 }, radius: 0.5 },
  keys: [0, 1, 2, 3, 4].map((time) => ({ time, rotation: new Quaternion().setFromAxisAngle(new Vector3(flip ? 1 : 0, 0, flip ? 0 : 1), -time * Math.PI / 2).toArray() })),
});
describe('authored attitude, engine travel', () => {
  it('finds a translated entry when the current edge position cannot hold the path', () => {
    const from = { x: 8, y: 0.4, z: 0, heading: Math.PI / 2 };
    const flight = { cruise: { clip: 'cruise', speed: 0.6 }, fades: { fly: 0.25, hover: 0.25 },
      lift: 0, bounds: { y: [0, 4], z: [-1, 1] }, landBounds: { x: [-8, 8], z: [-1, 1] } } as Flight;
    const fixed = planJet(motion(), 'cruise', from, from.heading, 0.6, 0.25, 0.25, 0.25);
    expect(checkJet(fixed, frame, null, 0, [-1, 1])).toEqual({ ok: false, reason: 'no-room' });
    const plan = jetCandidates(motion(), flight, frame, from, 0, [-1, 1], 0.8).next().value!;
    expect(plan.points[0]!.x).toBeLessThan(from.x);
    expect(plan.points.at(-1)!.x).toBeLessThanOrEqual(8);
    expect(plan.points[0]!.y).toBeGreaterThanOrEqual(0.8);
    expect(checkJet(plan, frame, null, 0, [-1, 1])).toEqual({ ok: true });
  });
  it('roll preserves its nose, flip reverses it halfway and exits at its original heading', () => {
    expect(jetNose(motion(), 2).z).toBeCloseTo(1);
    expect(jetNose(motion(true), 2).z).toBeCloseTo(-1);
    const plan = planJet(motion(true), 'cruise', { x: 0, y: 0.4, z: 0 }, Math.PI / 2, 0.6, 0.25, 0.25, 0.25);
    expect(plan.exitHeading).toBeCloseTo(Math.PI / 2);
    const forward = jetAt(plan, 1), reversed = jetAt(plan, 3);
    expect(reversed.x).toBeLessThan(forward.x);
  });
  it('retains a measured pivot without rotating the placed heading or doubling Root attitude', () => {
    const pivot = new Vector3(0.07, 0.14, -0.03), q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
    expect(new Vector3(0, 1, 0).applyQuaternion(q).x).toBeCloseTo(1);
    expect(pivot.clone().applyQuaternion(q).add(jetPivotOffset(pivot, q)).distanceTo(pivot)).toBeLessThan(1e-12);
  });
  it('flies the same reserved path at 30, 60 and 120 Hz and includes its brake', () => {
    const plan = planJet(motion(), 'cruise', { x: 0, y: 0.4, z: 0 }, Math.PI / 2, 0.6, 0.25, 0.25, 0.25);
    for (const fps of [30, 60, 120]) {
      let elapsed = 0;
      while (elapsed < plan.duration) elapsed = Math.min(plan.duration, elapsed + 1 / fps);
      expect(jetAt(plan, elapsed)).toEqual(jetAt(plan, plan.duration));
    }
    expect(jetAt(plan, plan.duration).x).toBeCloseTo(0.6 * (4 + 0.25 + 0.25), 5);
  });
  it('refuses a sideways-wing obstacle met only between clear endpoints', () => {
    const plan = planJet(motion(), 'cruise', { x: -1.4, y: 0.4, z: 0 }, Math.PI / 2, 0.6, 0.25, 0.25, 0.25);
    const solids = new SolidField({ eye: null, solids: [{ id: 'side', kind: 'box', center: [0, 1.1, 0.45], size: [0.1, 0.1, 0.1] }] }, { ground: { r: 0.2, yMin: 0, yMax: 1 }, air: null, takeOffRadius: 0.2 });
    expect(checkJet(plan, frame, null, 0, [-1, 1])).toEqual({ ok: true });
    expect(checkJet(plan, frame, solids, 0, [-1, 1])).toEqual({ ok: false, reason: 'clearance' });
    expect(checkJet(plan, { ...frame, distance: 1 }, null, 0, [-1, 1])).toEqual({ ok: false, reason: 'no-room' });
  });
  it('refuses invalid timing and speed rather than building a nonfinite reservation', () => {
    expect(() => planJet(motion(), 'cruise', { x: 0, y: 0, z: 0 }, 0, NaN, 0.25, 0.25, 0.25)).toThrow();
    expect(() => planJet(motion(), 'cruise', { x: 0, y: 0, z: 0 }, 0, 1, 0, 0.25, 0.25)).toThrow();
  });
  it('recovery retains the current point and attitude clock, decelerates, then finishes in place', () => {
    const original = planJet(motion(), 'cruise', { x: -1, y: 0.4, z: 0 }, Math.PI / 2, 0.6, 0.25, 0.25, 0.25);
    const time = 1.234, recovery = brakeJet(original, time);
    expect(jetAt(recovery, time)).toEqual(jetAt(original, time));
    expect(recovery.duration).toBe(original.duration);
    expect(recovery.motion).toBe(original.motion);
    expect(jetAt(recovery, time + 1).x).toBeCloseTo(jetAt(recovery, recovery.duration).x, 12);
    expect(jetAt(recovery, recovery.duration).x - jetAt(original, time).x).toBeCloseTo(original.speed * original.brake / 2, 4);
    expect(checkJet(recovery, frame, null, 0, [-1, 1], time)).toEqual({ ok: true });
  });
});
