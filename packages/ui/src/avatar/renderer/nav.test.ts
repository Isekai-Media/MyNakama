import { describe, it, expect } from 'vitest';
import { slideCollision, isPointClear, propFootprint, easeNavSpeed, type Circle } from './nav.ts';

const BODY = 0.24; // AVATAR_RADIUS
const T = 0.18; // SOLID_PROP_RADIUS

describe('slideCollision', () => {
  it('passes straight through empty space unchanged', () => {
    const r = slideCollision({ x: 0, z: 0 }, { x: 1, z: 0 }, BODY, []);
    expect(r.x).toBeCloseTo(1);
    expect(r.z).toBeCloseTo(0);
  });

  it('slides around an offset prop with forward progress (does not stall)', () => {
    const obs: Circle[] = [{ x: 0.5, z: 0.5, r: 0.3 }];
    const r = slideCollision({ x: 0, z: 0 }, { x: 1, z: 0 }, BODY, obs);
    expect(Math.hypot(r.x - 0.5, r.z - 0.5)).toBeGreaterThanOrEqual(0.3 + BODY - 1e-6); // outside
    expect(r.x).toBeGreaterThan(0.1); // made forward progress along travel
    expect(r.z).toBeLessThan(0); // slid to the open side
  });

  it('depenetrates a head-on prop instead of clipping through it', () => {
    const obs: Circle[] = [{ x: 0.5, z: 0, r: 0.4 }];
    const r = slideCollision({ x: 0, z: 0 }, { x: 0.6, z: 0 }, BODY, obs);
    expect(Math.hypot(r.x - 0.5, r.z)).toBeGreaterThanOrEqual(0.4 + BODY - 1e-6);
  });

  it('never traps the body between two adjacent props (corner pinch)', () => {
    const obs: Circle[] = [
      { x: 0.4, z: 0.35, r: 0.3 },
      { x: 0.4, z: -0.35, r: 0.3 },
    ];
    const r = slideCollision({ x: 0, z: 0 }, { x: 0.8, z: 0 }, BODY, obs);
    for (const o of obs) {
      expect(Math.hypot(r.x - o.x, r.z - o.z)).toBeGreaterThanOrEqual(o.r + BODY - 1e-6);
    }
  });
});

describe('isPointClear', () => {
  const obs: Circle[] = [{ x: 0, z: 0, r: 0.5 }];
  it('rejects a point inside a footprint', () => {
    expect(isPointClear({ x: 0.2, z: 0 }, BODY, obs)).toBe(false);
  });
  it('accepts a point well clear', () => {
    expect(isPointClear({ x: 2, z: 0 }, BODY, obs)).toBe(true);
  });
  it('honours the safety margin', () => {
    // 0.8 vs 0.5 + 0.24 + 0.2 = 0.94 → too close with margin, clear without
    expect(isPointClear({ x: 0.8, z: 0 }, BODY, obs, 0.2)).toBe(false);
    expect(isPointClear({ x: 0.8, z: 0 }, BODY, obs, 0)).toBe(true);
  });
});

describe('propFootprint', () => {
  it('infers solidity from the bbox when no metadata (back-compat)', () => {
    expect(propFootprint({ bboxRadius: 0.5, airborne: false, solidThreshold: T })).toEqual({
      radius: 0.5,
      solid: true,
    });
    expect(propFootprint({ bboxRadius: 0.1, airborne: false, solidThreshold: T })).toEqual({
      radius: 0.1,
      solid: false,
    });
  });

  it('airborne props never block, even with explicit solid metadata', () => {
    expect(
      propFootprint({ bboxRadius: 1, airborne: true, solidThreshold: T, collision: { solid: true, radius: 1 } }),
    ).toEqual({ radius: 0, solid: false });
  });

  it('honours explicit solid:false (a big but pass-through hero prop)', () => {
    expect(
      propFootprint({ bboxRadius: 0.6, airborne: false, solidThreshold: T, collision: { solid: false } }),
    ).toEqual({ radius: 0.6, solid: false });
  });

  it('honours an explicit radius override', () => {
    expect(
      propFootprint({ bboxRadius: 0.5, airborne: false, solidThreshold: T, collision: { radius: 0.9 } }),
    ).toEqual({ radius: 0.9, solid: true });
  });
});

describe('easeNavSpeed', () => {
  const RAMP = { accel: 6, decelBand: 0.45 };
  const dt = 1 / 60;

  it('accelerates from rest by at most accel*dt (no instant pop to cruise)', () => {
    const next = easeNavSpeed(0, 1.1, 5, dt, RAMP);
    expect(next).toBeCloseTo(6 * dt, 6); // 0.1 m/s, well below the 1.1 cruise
    expect(next).toBeLessThan(1.1);
  });

  it('cruises at the target once ramped up (clamps, never overshoots)', () => {
    expect(easeNavSpeed(1.1, 1.1, 5, dt, RAMP)).toBeCloseTo(1.1, 6);
    expect(easeNavSpeed(1.09, 1.1, 5, dt, RAMP)).toBeCloseTo(1.1, 6); // within one step → snaps
  });

  it('holds a lower speed the deeper into the decel band it gets', () => {
    // feed cur == the band's target so the accel cap doesn't mask the taper shape
    const mid = easeNavSpeed(0.55, 1.1, 0.225, dt, RAMP); // half band → ~0.55 m/s
    const nearGoal = easeNavSpeed(0.15, 1.1, 0.05, dt, RAMP); // near goal → minSpeed floor
    expect(mid).toBeLessThan(1.1); // eased off cruise
    expect(nearGoal).toBeLessThan(mid); // slower the closer it gets
    expect(nearGoal).toBeGreaterThan(0); // but still creeps in to close the last gap
  });

  it('decelBand 0 disables the taper — continuous loco paths cruise through waypoints', () => {
    // even right on top of the goal, no taper: speed holds at cruise (capped by accel ramp)
    expect(easeNavSpeed(1.1, 1.1, 0.01, dt, { accel: 6, decelBand: 0 })).toBeCloseTo(1.1, 6);
  });
});
