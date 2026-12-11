// Round 11 (review r10: motion f3698 +179.9 deg, day f2874, the +90 deg cases): a cruise leg began with a pivot on the
// hover seam, then `hover_to_fly` on the seam after. Now the turn is carried into the in-edge (planCruiseEntry, bank.ts):
// the cruise's travel starts with the edge as before (its ramp in IS the edge: the authored edges stay whole, the leg's
// timing untouched) at exactly the cruise speed, and over the turn the path follows the heading as it comes round (or,
// at a bound edge facing out, the course leads it: round 10's shape). The straight part is aimed at the leg's planned
// end; the curve uses some of the leg, so it ends on the way there, and that end passes the planner's own checks. Pure.
import { describe, it, expect } from 'vitest';
import { planCruiseEntry, type CruiseEntryAsk, type CruiseEntryPlan } from './bank.ts';
import { smooth, travelAt, travelled, type Travel } from './tracks.ts';

const DEG = Math.PI / 180;
/** A leg along +x from the origin: the edge's ramp in 1 s, 8 s to the last seam, the out-edge's ramp 1.2 s. */
const base = { speed: 0.6, rampIn: 1, seconds: 8, rampOut: 1.2 };
const length = (b = base) => b.speed * (b.seconds - b.rampIn / 2 + b.rampOut / 2);
const ask = (heading: number, over: Partial<CruiseEntryAsk> = {}): CruiseEntryAsk => ({
  at: { x: 0, z: 0 }, heading, to: { x: length(), z: 0 }, ...base, rate: 120 * DEG, inBounds: () => true, clear: () => true, ...over,
});
/** The travel the machine builds from a plan (startFly), starting at 0: the edge's linear ramp and the cruise speed, unchanged. */
const travelOf = (a: CruiseEntryAsk, p: CruiseEntryPlan): Travel => ({
  x0: a.at.x, z0: a.at.z, dx: p.dx, dz: p.dz, speed: a.speed, start: 0, fadeIn: a.rampIn, end: a.seconds, fadeOut: a.rampOut, bend: p.bend,
});
function share(a: CruiseEntryAsk, p: CruiseEntryPlan, F = 0.25): number {
  const t = travelOf(a, p), n = 800;
  let at = 0, all = 0;
  for (let i = 0; i < n; i++) {
    const s0 = (i / n) * p.bend.duration, s1 = ((i + 1) / n) * p.bend.duration;
    const q0 = travelAt(t, s0), q1 = travelAt(t, s1), v = Math.hypot(q1.x - q0.x, q1.z - q0.z) / (s1 - s0);
    const dh = Math.abs(p.bend.delta) * (smooth((i + 1) / n) - smooth(i / n));
    all += dh;
    if (v >= F * a.speed) at += dh;
  }
  return at / all;
}
/** The plan's end lies on its straight part, on the way to the planned end (short of it, or past it). */
function onTheWay(a: CruiseEntryAsk, p: CruiseEntryPlan): void {
  const t = travelOf(a, p), end = travelAt(t, t.end + t.fadeOut);
  expect(end.x).toBeCloseTo(p.end.x, 9);
  expect(end.z).toBeCloseTo(p.end.z, 9);
  expect(Math.abs((a.to.x - p.end.x) * p.dz - (a.to.z - p.end.z) * p.dx)).toBeLessThan(1e-9);
}

describe('planCruiseEntry: the turn carried into the cruise\'s in-edge (round 11)', () => {
  for (const [name, heading] of [['a reversal (180 deg)', -Math.PI / 2], ['a quarter turn (90 deg)', 0], ['a 25 deg turn', (90 - 25) * DEG]] as const) {
    it(`${name}: at the cruise speed in the leg's own time, it ends on the way to the leg's end, most of the turn at speed`, () => {
      const a = ask(heading), p = planCruiseEntry(a) as CruiseEntryPlan;
      expect(p, JSON.stringify(p)).toHaveProperty('bend');
      onTheWay(a, p);
      // The turn spans the edge's ramp in at least (the speed ramps with it), at most the air turn rate.
      expect(p.bend.duration).toBeCloseTo(Math.max(a.rampIn, Math.abs(p.bend.delta) / a.rate), 9);
      // It ends the turn facing along the straight part (it never flies sideways into the cruise).
      expect(Math.abs(Math.atan2(Math.sin(p.heading - Math.atan2(p.dx, p.dz)), Math.cos(p.heading - Math.atan2(p.dx, p.dz))))).toBeLessThan(1 * DEG);
      expect(share(a, p)).toBeGreaterThanOrEqual(0.6);
      // The leg's own time and ramps: the distance flown is the leg's, its edges whole.
      const t = travelOf(a, p);
      expect(travelled(t, t.end + t.fadeOut)).toBeCloseTo(a.seconds - a.rampIn / 2 + a.rampOut / 2, 9);
      const off = Math.hypot(p.end.x - a.to.x, p.end.z - a.to.z);
      console.log(`${name}: turn ${(p.bend.delta / DEG).toFixed(1)} deg over ${p.bend.duration.toFixed(2)} s, lead ${p.lead}, ends ${off.toFixed(3)} u from the plan, ${(share(a, p) * 100).toFixed(0)}% of the turn at speed`);
      expect(off).toBeLessThan(0.1 * length());
    });
  }

  it('a turn under BANK_MIN_RADIANS turns first (no entry)', () => {
    expect(planCruiseEntry(ask((90 - 8) * DEG))).toHaveProperty('why');
  });

  it('at a bound edge facing out, a course-led entry whose turn outlasts the in-edge is refused (it would fly the cruise loop sideways)', () => {
    const r = planCruiseEntry(ask(-Math.PI / 2, { inBounds: (q) => q.x >= -0.01 })) as { why: string };
    expect(r.why).toMatch(/bounds/);
  });

  it('at a bound edge facing out, with an in-edge long enough for the turn: the course leads the heading (round 10\'s shape), never out of the bounds, facing its course by full speed, most of the turn still at speed', () => {
    const long = { ...base, rampIn: 1.6 }, a = ask(-Math.PI / 2, { ...long, to: { x: length(long), z: 0 }, inBounds: (q) => q.x >= -0.01 }), p = planCruiseEntry(a) as CruiseEntryPlan;
    expect(p, JSON.stringify(p)).toHaveProperty('bend');
    expect(p.lead).toBeLessThan(1);
    onTheWay(a, p);
    const t = travelOf(a, p);
    for (let s = 0; s <= p.bend.duration; s += 0.01) expect(travelAt(t, s).x).toBeGreaterThanOrEqual(-0.01 - 1e-9);
    expect(p.bend.duration).toBeLessThanOrEqual(a.rampIn + 1e-9);
    expect(share(a, p)).toBeGreaterThanOrEqual(0.6);
    console.log(`course-led reversal: lead ${p.lead}, ends ${Math.hypot(p.end.x - a.to.x, p.end.z - a.to.z).toFixed(3)} u from the plan, ${(share(a, p) * 100).toFixed(0)}% of the turn at speed`);
  });

  it('it never ends where the planner may not: an end refused, it turns first and says why', () => {
    const a = ask(-Math.PI / 2, { endOk: () => false });
    expect((planCruiseEntry(a) as { why: string }).why).toMatch(/off the leg's end, where it may not/);
  });

  it('where no shape stays in the bounds or misses the solids, it turns first, and says why', () => {
    expect((planCruiseEntry(ask(-Math.PI / 2, { inBounds: (q) => Math.hypot(q.x, q.z) < 1e-9 })) as { why: string }).why).toMatch(/bounds.*no course-led entry fits either/);
    expect((planCruiseEntry(ask(-Math.PI / 2, { clear: () => false })) as { why: string }).why).toMatch(/solid/);
  });

  it('a leg too short to carry the turn turns first', () => {
    const short = { ...base, seconds: 1.2 };
    expect(planCruiseEntry(ask(-Math.PI / 2, { ...short, to: { x: length(short), z: 0 } }))).toHaveProperty('why');
  });
});
