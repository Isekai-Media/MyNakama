// Round 6 rank 2 (the review 2026-10-27): the walk's ends load and release. The pure weights, the eased travel (the
// same distance, translation on the push, a stop with no jolt), per energy, and the validator.
import { describe, it, expect } from 'vitest';
import { blendTimingFor, validateWalkBlend, walkBlendWeights, type WalkBlendSpec } from './walkBlend.ts';
import { travelled, type Travel } from '../tracks.ts';

const SPEC: WalkBlendSpec = {
  easeTravel: true,
  load: { peakAt: 0.35, weight: 1 },
  brake: { holdSeconds: 0.1, releaseSeconds: 0.45, weight: 1 },
  energies: { calm: { load: { weight: 0.7 }, brake: { weight: 0.7, releaseSeconds: 0.7 } }, hyper: { load: { peakAt: 0.25 }, brake: { releaseSeconds: 0.25 } } },
  poses: { load: { Root: { rotation: [0.0349, 0, 0, 0.999391], translation: [0, -0.012, 0.008] } }, brake: { Root: { translation: [0, -0.014, -0.008] } } },
};
const W = { start: 10, fadeIn: 0.6, end: 13, fadeOut: 0.3 };
const at = (t: number, s: WalkBlendSpec = SPEC, e: 'calm' | 'hyper' | null = null) => walkBlendWeights(blendTimingFor(s, e), W, t);

describe('the walk blend weights', () => {
  it('the load rises over the start fade to its peak at peakAt, then releases into the stride; 0 outside', () => {
    expect(at(9.9)).toEqual({ load: 0, brake: 0 });
    expect(at(W.start + 0.35 * W.fadeIn).load).toBeCloseTo(1, 9);
    expect(at(W.start + 0.15 * W.fadeIn).load).toBeGreaterThan(0);
    expect(at(W.start + W.fadeIn).load).toBe(0);
    expect(at(11.5)).toEqual({ load: 0, brake: 0 });
  });
  it('the brake rises as the travel decelerates, is whole at the stop (the planted step), holds, then releases after it', () => {
    expect(at(W.end - 0.01).brake).toBe(0);
    expect(at(W.end + 0.15).brake).toBeGreaterThan(0);
    expect(at(W.end + W.fadeOut).brake).toBe(1);
    expect(at(W.end + W.fadeOut + 0.1).brake).toBe(1);
    expect(at(W.end + W.fadeOut + 0.3).brake).toBeGreaterThan(0);
    expect(at(W.end + W.fadeOut + 0.1 + 0.45).brake).toBe(0);
  });
  it('per energy: Calm loads and brakes smaller and releases slower; Hyper releases sharper', () => {
    expect(at(W.start + 0.35 * W.fadeIn, SPEC, 'calm').load).toBeCloseTo(0.7, 9);
    const after = W.end + W.fadeOut + 0.1 + 0.3;
    expect(at(after, SPEC, 'hyper').brake).toBe(0);
    expect(at(after, SPEC, 'calm').brake).toBeGreaterThan(at(after).brake);
    expect(at(W.start + 0.25 * W.fadeIn, SPEC, 'hyper').load).toBeCloseTo(1, 9);
  });
});

describe('the eased travel', () => {
  const T: Travel = { x0: 0, z0: 0, dx: 0, dz: 1, speed: 1, start: 0, fadeIn: 0.6, end: 3, fadeOut: 0.3 };
  const E = { ...T, ease: true };
  it('covers exactly the same distance at the end of each fade and at rest (every leg length holds)', () => {
    for (const t of [0.6, 1.7, 3, 3.3, 9]) expect(travelled(E, t)).toBeCloseTo(travelled(T, t), 12);
  });
  it('translation waits for the push: early in the start fade it has gone less than half the ramp\'s way', () => {
    expect(travelled(E, 0.12)).toBeLessThan(travelled(T, 0.12) / 2);
  });
  it('the stop lands with no jolt: the speed in the last 1% of the stop fade is under 0.1% of full', () => {
    const dt = 0.003, v = (travelled(E, 3.3) - travelled(E, 3.3 - dt)) / dt;
    expect(v).toBeLessThan(0.001);
    expect((travelled(T, 3.3) - travelled(T, 3.3 - dt)) / dt).toBeGreaterThan(v); // the ramp still moved there
  });
  it('the deceleration is over before the body returns to neutral: speed 0 at the stop, the brake still whole after it', () => {
    const stop = T.end + T.fadeOut;
    expect(travelled(E, stop + 0.05) - travelled(E, stop)).toBe(0);
    expect(walkBlendWeights(blendTimingFor(SPEC, null), T, stop + 0.05).brake).toBe(1);
  });
});

describe('the walk blend as data', () => {
  it('accepts the block and refuses bad timing and oversized or non-unit deltas with their reasons', () => {
    expect(validateWalkBlend(SPEC)).toEqual([]);
    const bad = validateWalkBlend({
      easeTravel: 'yes', load: { peakAt: 1, weight: 2 }, brake: { holdSeconds: 0, releaseSeconds: 0, weight: 1 }, energies: { frantic: {} },
      poses: { load: { Root: { rotation: [0, 0, 0, 2] } }, brake: { Spine2: { rotation: [0.6, 0, 0, 0.8] }, Root: { translation: [0, 0.2, 0] } } },
    });
    for (const word of ['easeTravel', 'load needs', 'brake needs', 'energies keys', 'poses.load.Root.rotation', 'poses.brake.Spine2.rotation turns', 'poses.brake.Root.translation']) {
      expect(bad.some((e) => e.includes(word)), word).toBe(true);
    }
  });
});
