// Round 11 (review r10, motion f8295: -54.3 deg, then a hover, then the glide 4.5 s later): turns under round 9's 60 deg
// bank too, from BANK_MIN_RADIANS (10 deg). A small turn's curve lasts at least the travel's own ramp in (`minSeconds`:
// the machine passes the glide's straight ramp), so a small bank never pushes off harder than a straight glide does;
// its share of the turn made at speed is still 1 - F. Under 10 deg it still turns first (a correction, 0.08 s at 120/s).
import { describe, it, expect } from 'vitest';
import { BANK_MIN_RADIANS, planBank, type BankAsk, type BankPlan } from './bank.ts';
import { smooth, travelAt, type Travel } from './tracks.ts';

const DEG = Math.PI / 180;
const ask = (over: Partial<BankAsk> = {}): BankAsk => ({
  at: { x: 0, z: 0 }, heading: 0, to: { x: 0, z: 1 }, speed: 0.6, fadeOut: 1.2, rate: 120 * DEG, minSeconds: 0.4,
  inBounds: () => true, clear: () => true, ...over,
});
const travelOf = (a: BankAsk, p: BankPlan): Travel => ({
  x0: a.at.x, z0: a.at.z, dx: p.dx, dz: p.dz, speed: p.speed, start: 0, fadeIn: p.bend.duration, ease: true, end: p.seconds, fadeOut: p.fadeOut, bend: p.bend,
});
/** A target `deg` off the heading (0: +z), `d` units away. */
const off = (deg: number, d = 1.5) => ({ x: Math.sin(deg * DEG) * d, z: Math.cos(deg * DEG) * d });
/** The share of the bend's heading change made at F of the plan's speed or more (bank.test's measure). */
function share(a: BankAsk, p: BankPlan, F = 0.25): number {
  const t = travelOf(a, p), n = 600;
  let at = 0, all = 0;
  for (let i = 0; i < n; i++) {
    const s0 = (i / n) * p.bend.duration, s1 = ((i + 1) / n) * p.bend.duration;
    const q0 = travelAt(t, s0), q1 = travelAt(t, s1), v = Math.hypot(q1.x - q0.x, q1.z - q0.z) / (s1 - s0);
    const dh = Math.abs(p.bend.delta) * (smooth((i + 1) / n) - smooth(i / n));
    all += dh;
    if (v >= F * p.speed) at += dh;
  }
  return at / all;
}

describe('planBank: the small turns (round 11)', () => {
  it('the threshold is 10 deg: a turn under it turns first; one over it banks', () => {
    expect(BANK_MIN_RADIANS).toBeCloseTo(10 * DEG, 9);
    expect(planBank(ask({ to: off(8) }))).toHaveProperty('why');
    expect(planBank(ask({ to: off(12) }))).toHaveProperty('bend');
  });

  for (const deg of [-54.3, 25, 15]) {
    it(`a ${deg} deg turn banks: its curve lasts at least the ramp in, ends at the target, and makes 1 - F of the turn at speed`, () => {
      const a = ask({ to: off(deg) }), p = planBank(a) as BankPlan;
      expect(p).toHaveProperty('bend');
      expect(p.bend.duration).toBeGreaterThanOrEqual(a.minSeconds! - 1e-9);
      expect(p.bend.duration).toBeCloseTo(Math.max(a.minSeconds!, Math.abs(p.bend.delta) / a.rate), 9);
      const t = travelOf(a, p), end = travelAt(t, t.end + t.fadeOut);
      expect(end.x).toBeCloseTo(a.to.x, 6);
      expect(end.z).toBeCloseTo(a.to.z, 6);
      expect(share(a, p)).toBeGreaterThanOrEqual(0.7);
    });
  }

  it('a big turn is unchanged by the ramp floor (round 9\'s curve: 90 deg at 120/s is 0.75 s, over 0.4)', () => {
    const a = ask({ to: off(90) }), p = planBank(a) as BankPlan;
    expect(p.bend.duration).toBeCloseTo(Math.abs(p.bend.delta) / a.rate, 9);
    const { minSeconds: _m, ...without } = a;
    expect((planBank(without) as BankPlan).bend.duration).toBeCloseTo(p.bend.duration, 9);
  });
});
