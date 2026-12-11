// The look-at layer's core (LOOK_AT.md, frozen), pure: a wanted gaze (yaw, pitch, roll relative to the body) split over
// the neck chain and the head by share, each joint's sum with the turn layer clamped by its limits, the eyes taking the
// rest, turned no faster than maxDegPerSecond and eased (no snaps), and yielding to a clip that owns the channel.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { GazeSolver, resolveGazeRig, DROP_BEYOND_REACH_DEG } from './gazeSolver.ts';
import type { LookAtRig } from '../contracts/lookAt.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: LookAtRig = card.behaviour.lookAt;
const DEG = Math.PI / 180, DT = 1 / 60;
const WITH_EYES: LookAtRig = { ...D3, eyes: { left: 'Eye_L', right: 'Eye_R', yawDeg: [-25, 25], pitchDeg: [-15, 15] } };
const ZERO_TURN = [0, 0, 0];
const settle = (s: GazeSolver, aim: { yaw: number; pitch: number; roll: number } | null, seconds = 3, owns: string[] = [], turn = ZERO_TURN) => {
  let out = s.update(DT, aim, owns, turn);
  for (let t = DT; t < seconds; t += DT) out = s.update(DT, aim, owns, turn);
  return out;
};
const total = (o: ReturnType<GazeSolver['update']>, k: 'yaw' | 'pitch' | 'roll') => o.joints.reduce((a, j) => a + j[k], 0);

describe('the gaze solver on D3\'s mapping', () => {
  const rig = resolveGazeRig(D3);

  it('a target within reach: the chain turns to it, split by share, each joint inside its limits', () => {
    const out = settle(new GazeSolver(rig), { yaw: 20 * DEG, pitch: 5 * DEG, roll: 0 });
    expect(total(out, 'yaw')).toBeCloseTo(20 * DEG, 4);
    expect(total(out, 'pitch')).toBeCloseTo(5 * DEG, 4);
    rig.joints.forEach((j, i) => {
      expect(out.joints[i]!.yaw).toBeCloseTo(20 * DEG * j.share, 4);
      expect(out.joints[i]!.yaw).toBeLessThanOrEqual(j.yaw[1] + 1e-9);
    });
    expect(out.eyes).toBeNull(); // D3 has no eye bones yet
  });

  it('beyond reach it is never over-rotated; far behind, the gaze drops to rest', () => {
    const reach = rig.joints.reduce((a, j) => a + j.yaw[1], 0);
    const out = settle(new GazeSolver(rig), { yaw: reach + 10 * DEG, pitch: 0, roll: 0 });
    expect(total(out, 'yaw')).toBeCloseTo(reach, 6);
    rig.joints.forEach((j, i) => expect(out.joints[i]!.yaw).toBeLessThanOrEqual(j.yaw[1] + 1e-9));
    const behind = settle(new GazeSolver(rig), { yaw: reach + (DROP_BEYOND_REACH_DEG + 5) * DEG, pitch: 0, roll: 0 });
    expect(Math.abs(total(behind, 'yaw'))).toBeLessThan(1e-6);
  });

  it('no snaps: from rest to a target the head turns no faster than maxDegPerSecond, and eases in and out', () => {
    const s = new GazeSolver(rig);
    let prev = 0, fastest = 0;
    const steps: number[] = [];
    for (let t = 0; t < 2; t += DT) {
      const y = total(s.update(DT, { yaw: 28 * DEG, pitch: 0, roll: 0 }, [], ZERO_TURN), 'yaw');
      steps.push(y - prev);
      fastest = Math.max(fastest, Math.abs(y - prev) / DT);
      prev = y;
    }
    expect(fastest).toBeLessThanOrEqual(rig.maxHead + 1e-9);
    expect(steps[0]!).toBeLessThan(steps[5]!); // it eases in: the first frame moves least
  });

  it('the yield: a clip that owns the head fades the layer to zero over yieldFadeSeconds, and back after', () => {
    const s = new GazeSolver(rig), aim = { yaw: 20 * DEG, pitch: 0, roll: 0 };
    const full = total(settle(s, aim), 'yaw');
    let o = s.update(DT, aim, ['head'], ZERO_TURN);
    for (let t = DT; t < rig.yieldFade / 2 - 1e-9; t += DT) o = s.update(DT, aim, ['head'], ZERO_TURN);
    expect(total(o, 'yaw') / full).toBeGreaterThan(0.4);
    expect(total(o, 'yaw') / full).toBeLessThan(0.6);
    o = settle(s, aim, rig.yieldFade, ['head']);
    expect(Math.abs(total(o, 'yaw'))).toBeLessThan(1e-9);
    o = settle(s, aim, rig.yieldFade + DT);
    expect(total(o, 'yaw')).toBeCloseTo(full, 6);
  });

  it('the turn layer\'s head lead and the gaze share each joint\'s limits: their sum is clamped', () => {
    const head = rig.joints.length - 1, turn = rig.joints.map((_, i) => (i === head ? 10 * DEG : 0));
    const out = settle(new GazeSolver(rig), { yaw: 28 * DEG, pitch: 0, roll: 0 }, 3, [], turn);
    expect(turn[head]! + out.joints[head]!.yaw).toBeLessThanOrEqual(rig.joints[head]!.yaw[1] + 1e-9);
  });

  it('spoken to: a head tilt (roll) inside the head\'s roll limits; the neck (no roll) never rolls', () => {
    const out = settle(new GazeSolver(rig), { yaw: 0, pitch: 0, roll: 40 * DEG });
    expect(out.joints.at(-1)!.roll).toBeCloseTo(rig.joints.at(-1)!.roll[1], 6);
    for (const j of out.joints.slice(0, -1)) expect(j.roll).toBe(0);
  });
});

describe('the eyes take the rest', () => {
  it('beyond the chain\'s reach the eyes turn on, inside their own limits', () => {
    const rig = resolveGazeRig(WITH_EYES), reach = rig.joints.reduce((a, j) => a + j.yaw[1], 0);
    const out = settle(new GazeSolver(rig), { yaw: reach + 15 * DEG, pitch: 0, roll: 0 });
    expect(out.eyes!.yaw).toBeCloseTo(15 * DEG, 4);
    const far = settle(new GazeSolver(rig), { yaw: reach + 40 * DEG, pitch: 0, roll: 0 });
    expect(far.eyes!.yaw).toBeCloseTo(25 * DEG, 6);
    expect(settle(new GazeSolver(rig), { yaw: 10 * DEG, pitch: 0, roll: 0 }).eyes!.yaw).toBeCloseTo(0, 4);
  });
});
