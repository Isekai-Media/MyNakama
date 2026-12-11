// The banked curve's planner (round 9, bank.ts): pure. The travel ends exactly where it was planned; the curve follows the
// heading as it eases round while the speed eases up from rest on the same smoothstep; a small turn, a curve out of the
// bounds or into a solid, or one that would overshoot gives null (the caller turns first, as before).
import { describe, it, expect } from 'vitest';
import { BANK_MIN_RADIANS, planBank, type BankAsk, type BankPlan } from './bank.ts';
import { BEND_SAMPLES, smooth, travelAt, type Travel } from './tracks.ts';

const DEG = Math.PI / 180;
const ask = (over: Partial<BankAsk> = {}): BankAsk => ({
  at: { x: 0, z: 0 }, heading: -Math.PI / 2, to: { x: 1, z: 0 }, speed: 0.6, fadeOut: 1.2, rate: 120 * DEG,
  inBounds: () => true, clear: () => true, ...over,
});
/** The travel the machine builds from a plan (startBanked), starting at 0. */
const travelOf = (a: BankAsk, p: BankPlan): Travel => ({
  x0: a.at.x, z0: a.at.z, dx: p.dx, dz: p.dz, speed: p.speed, start: 0, fadeIn: p.bend.duration, ease: true, end: p.seconds, fadeOut: p.fadeOut, bend: p.bend,
});

describe('planBank', () => {
  it('a reversal (180 deg) ends exactly at the target, flying along its heading through the curve', () => {
    const a = ask(), p = (planBank(a) as BankPlan);
    expect(p).toHaveProperty('bend');
    expect(p).toMatchObject({ lead: 1, speed: a.speed }); // with room, round 9's curve exactly (round 10 changes nothing)
    expect(p.instead).toBeUndefined();
    const t = travelOf(a, p), end = travelAt(t, t.end + t.fadeOut);
    expect(end.x).toBeCloseTo(1, 6);
    expect(end.z).toBeCloseTo(0, 6);
    // Along the curve the step taken points along the heading at that moment (it never slides sideways or backwards).
    for (let k = 1; k < BEND_SAMPLES; k++) {
      const s0 = ((k - 0.5) / BEND_SAMPLES) * p.bend.duration, s1 = ((k + 0.5) / BEND_SAMPLES) * p.bend.duration;
      const a0 = travelAt(t, s0), a1 = travelAt(t, s1), h = p.bend.from + p.bend.delta * smooth(k / BEND_SAMPLES);
      const along = (a1.x - a0.x) * Math.sin(h) + (a1.z - a0.z) * Math.cos(h), side = Math.abs((a1.x - a0.x) * Math.cos(h) - (a1.z - a0.z) * Math.sin(h));
      expect(along).toBeGreaterThan(0);
      expect(side).toBeLessThan(along * 0.1);
    }
    // The heading it ends the curve on points from the curve's end to the target (the straight part runs along it).
    expect(Math.abs(Math.atan2(p.dx, p.dz) - Math.atan2(Math.sin(p.heading), Math.cos(p.heading)))).toBeLessThan(1 * DEG);
  });

  it('a turn under BANK_MIN_RADIANS is not banked; at it and over, it is', () => {
    const under = BANK_MIN_RADIANS - 2 * DEG, over = BANK_MIN_RADIANS + 2 * DEG;
    expect(planBank(ask({ heading: Math.PI / 2 - under, to: { x: 1, z: 0 } }))).toHaveProperty('why');
    expect(planBank(ask({ heading: Math.PI / 2 - over, to: { x: 1, z: 0 } }))).toHaveProperty('bend');
  });

  it('the curve stays in the bounds and clear of the solids, trying the other way round a reversal; else a named refusal', () => {
    // Facing -x, sent to +x: either way round. With +z forbidden it curves through -z, and the other way.
    const viaMinusZ = planBank(ask({ inBounds: (q) => q.z <= 1e-9 })) as BankPlan, viaPlusZ = planBank(ask({ inBounds: (q) => q.z >= -1e-9 })) as BankPlan;
    expect(viaMinusZ).toHaveProperty('bend');
    expect(viaPlusZ).toHaveProperty('bend');
    // Round 10: with no room off the line z = 0, round 9's curve is refused either way round, and the course-led shape
    // flies (the course is the new one from the start: a straight path along the line while the body turns).
    const line = planBank(ask({ inBounds: (q) => Math.abs(q.z) < 1e-9 })) as BankPlan;
    expect(line).toMatchObject({ lead: 0, speed: 0.6, instead: 'the curve would carry it farther out of the flight bounds (either way round)' });
    expect(Math.sign(viaMinusZ.bend.delta)).toBe(-Math.sign(viaPlusZ.bend.delta));
    // No room inward at all: refused, named.
    expect(planBank(ask({ inBounds: (q) => q.x <= 1e-9 }))).toEqual({ why: 'the curve would carry it farther out of the flight bounds (either way round); no slower or course-led curve fits either' });
    expect(planBank(ask({ clear: () => false }))).toHaveProperty('why');
  });

  it('a near-reversal (160 deg) goes the long way round when the short way has no room', () => {
    // Facing -x, the target 20 deg off straight behind (toward +z): the short way (160 deg) swings out through +z; with
    // room only up to z 0.02 it goes the long way round (200 deg), through -z.
    const a = ask({ to: { x: 1, z: Math.tan(20 * DEG) }, inBounds: (q) => q.z <= 0.02 }), p = planBank(a) as BankPlan;
    expect(p).toHaveProperty('bend');
    expect(Math.abs(p.bend.delta)).toBeGreaterThan(Math.PI); // the long way: 200 deg
  });

  it('a target too near to finish the curve and its ramp out is not banked (it would overshoot)', () => {
    expect(planBank(ask({ to: { x: 0.05, z: 0 } }))).toHaveProperty('why');
  });

  // Round 10 (review r9: day f10138, live 21:11:14.551): at a bound edge facing out, every curve that follows the heading
  // first travels outward. The course leads the heading instead: no sample of the path is farther out than the start,
  // the travel still ends exactly at the target, and the heading still turns over the whole curve.
  it('at a bound edge facing out, the turn back flies a course-led curve: never farther out, ending at the target', () => {
    const inBounds = (q: { x: number; z: number }) => q.x >= -1e-9; // the edge is x = 0; it faces -x, out
    const a = ask({ heading: -Math.PI / 2, to: { x: 1.2, z: 0.15 }, inBounds }), p = planBank(a) as BankPlan;
    expect(p).toHaveProperty('bend');
    expect(p.lead).toBeLessThan(1);
    expect(p.instead).toMatch(/farther out of the flight bounds/);
    const t = travelOf(a, p);
    for (let i = 0; i <= 200; i++) expect(travelAt(t, (i / 200) * (t.end + t.fadeOut)).x).toBeGreaterThanOrEqual(-1e-9);
    const end = travelAt(t, t.end + t.fadeOut);
    expect(end.x).toBeCloseTo(1.2, 6);
    expect(end.z).toBeCloseTo(0.15, 6);
    expect(Math.abs(p.bend.delta)).toBeGreaterThan(Math.PI / 2); // the whole turn is still flown in the curve
  });

  it('the solids are asked as for a turning body along a course-led curve (it may face any way), as for the heading on round 9\'s', () => {
    const asked: Array<boolean | undefined> = [];
    const clear = (_a: unknown, _b: unknown, turning?: boolean) => { asked.push(turning); return true; };
    const led = planBank(ask({ heading: -Math.PI / 2, to: { x: 1.2, z: 0.15 }, inBounds: (q) => q.x >= -1e-9, clear })) as BankPlan;
    expect(led.lead).toBeLessThan(1);
    expect(asked.slice(-(BEND_SAMPLES + 1), -1).every((t) => t === true)).toBe(true); // the plan's curve: every segment turning
    expect(asked.at(-1)).toBeFalsy(); // the straight on: it faces its way
    asked.length = 0;
    expect((planBank(ask({ clear })) as BankPlan).lead).toBe(1);
    expect(asked.every((t) => !t)).toBe(true);
  });

  // Round 10 (review r9: motion f8876, 0.39 u at 130 deg): a target too near to finish the curve at the leg's speed is
  // flown slower (a short hop is a slower one), ending exactly there; one too near even at the slowest shape is refused.
  it('a near target behind it is flown slower, ending at the target; nearer than the slowest shape fits is refused', () => {
    const a = ask({ heading: 0, to: { x: 0.45, z: -0.35 } }), p = planBank(a) as BankPlan;
    expect(p).toHaveProperty('bend');
    expect(p.speed).toBeLessThan(a.speed);
    expect(p.speed).toBeGreaterThanOrEqual(0.65 * a.speed - 1e-9); // the slowest shape (SHAPES)
    expect(p.fadeOut / a.fadeOut).toBeCloseTo(p.speed / a.speed, 9); // it brakes no harder than a full-speed arrival
    expect(p.instead).toMatch(/too near to finish the curve/);
    const t = travelOf(a, p), end = travelAt(t, t.end + t.fadeOut);
    expect(end.x).toBeCloseTo(0.45, 6);
    expect(end.z).toBeCloseTo(-0.35, 6);
    expect(planBank(ask({ heading: 0, to: { x: 0.1, z: -0.1 } }))).toHaveProperty('why');
  });

  it('the share of the heading change made at a fraction F of the leg speed is 1 - F (the same smoothstep)', () => {
    const a = ask(), p = (planBank(a) as BankPlan), t = travelOf(a, p), F = 0.25, n = 600;
    let at = 0, all = 0;
    for (let i = 0; i < n; i++) {
      const s0 = (i / n) * p.bend.duration, s1 = ((i + 1) / n) * p.bend.duration;
      const q0 = travelAt(t, s0), q1 = travelAt(t, s1), v = Math.hypot(q1.x - q0.x, q1.z - q0.z) / (s1 - s0);
      const dh = Math.abs(p.bend.delta) * (smooth((i + 1) / n) - smooth(i / n));
      all += dh;
      if (v >= F * a.speed) at += dh;
    }
    // Exactly 1 - F in the continuous curve; the arc is sampled in BEND_SAMPLES steps, so within one step of it.
    expect(Math.abs(at / all - (1 - F))).toBeLessThan(1.5 / BEND_SAMPLES);
  });
});
