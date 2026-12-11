/**
 * The banked curve (round 9; review r8, day 146.48-148.21 s and 263.41-271.85 s: an in-place air pivot, then a separate
 * drift). Where a heading change of BANK_MIN_RADIANS or more is followed by travel the hover carries (a drift, a glide),
 * the travel starts WITH the turn: over the turn the speed eases up from rest on the same smoothstep the heading eases
 * round on, and the path follows the heading (a curve that tightens nowhere: its radius grows from zero with the speed),
 * then runs straight on. The share of the heading change made at a fraction F of the leg's speed is then exactly 1 - F.
 * The straight part is aimed so the travel ends exactly where it was planned (the planner's checks still hold); the
 * curve's own samples are checked against the flight bounds and the solids. Pure: no clock, no companion data.
 *
 * Round 10 (review r9, item 1: day f10138, motion f8876, live 21:11:14.551): where that curve has no room, the nearest
 * shape that fits is flown instead of a pivot, the checks unchanged. At a bound edge facing out (or on a top beyond the
 * bounds) a curve that follows the heading travels outward first, so the COURSE leads the heading: the path comes round
 * within the first `lead` of the turn while the body is still turning (a hover pushes off toward its new course, the
 * chest leading), and never swings out. Toward a target too near to finish the curve, the curve is flown slower (a short
 * hop is a slower one). The shapes are tried nearest the round 9 curve first (SHAPES): its whole speed before its lead.
 */
import { BEND_SAMPLES, TAU, bendArc, smooth, travelled, turnBetween, type Bend, type Travel } from './tracks.ts';

/**
 * The shapes tried, in order: the share of the leg's speed the curve is flown at (highest first: the share of the turn
 * made at speed falls with it: 1 - F / speed, so 0.65 is the slowest that keeps it over 0.6 at F = 0.25; the ramp out
 * is shortened with the speed, so it brakes no harder than a full-speed arrival), and within each the course's lead (1: the round 9
 * curve, the course is the heading; 0: the course is the new one from the start, a straight path while the body turns).
 */
export const SHAPES: ReadonlyArray<{ speed: number; lead: number }> = [1, 0.85, 0.75, 0.65].flatMap((speed) => [1, 0.75, 0.5, 0.25, 0].map((lead) => ({ speed, lead })));

/**
 * A turn this big that is followed by travel is flown as a banked curve. Round 9 set 60 degrees; round 11 (review r10,
 * motion f8295: a -54.3 deg pivot, the glide 4.5 s after) lowers it to 10: under that a turn is a correction (0.08 s at
 * D3's 120 deg/s), turned first.
 */
export const BANK_MIN_RADIANS = (10 * Math.PI) / 180;
const BANK_MIN_DEG = Math.round((BANK_MIN_RADIANS * 180) / Math.PI);
/** Aiming passes (the curve depends on the final heading it aims for; each pass shrinks the miss about tenfold). */
const AIM_PASSES = 6;
/** The straight part must run within this of the heading the curve ends on (else the aim did not converge: the target
 *  lies inside the turning circle, and the travel would loop out and slide back). */
const AIM_TOLERANCE = (5 * Math.PI) / 180;
/** Within this of a half turn, both ways round are tried (the shortest first): a near-reversal may go the long way
 *  round, at most twice this longer, when the short way has no room (a curve near the depth edge swings inward). */
const REVERSAL_EPS = (30 * Math.PI) / 180;

export interface BankAsk {
  /** Where it is (units, ground plane) and the heading it faces now. */
  at: { x: number; z: number };
  heading: number;
  /** Where the travel must end, its full speed (units/s), its ramp out (s), and the turn rate in the air (rad/s). */
  to: { x: number; z: number };
  speed: number;
  fadeOut: number;
  rate: number;
  /**
   * Round 11: the curve lasts at least this long, seconds (the travel's own straight ramp in): a small turn is flown slower
   * than the turn rate, so its push-off is never harder than a straight start's. Absent: the turn rate alone.
   */
  minSeconds?: number;
  /** A point the curve may pass through (the flight bounds); a curve segment that is clear (the solids). */
  inBounds: (p: { x: number; z: number }) => boolean;
  /** `turning` (round 10): the body is still turning along this segment while its course leads its heading (it may
   *  face any way on it); else it faces along the segment. */
  clear: (a: { x: number; z: number }, b: { x: number; z: number }, turning?: boolean) => boolean;
}

export interface BankPlan {
  /** The travel's curved start (its duration is the turn's, and the travel's eased ramp in). */
  bend: Bend;
  /** The straight part's unit direction (from the curve's end to the target) and the travel's length before its ramp out. */
  dx: number;
  dz: number;
  seconds: number;
  /** The heading it faces when the curve ends (the turn's target). */
  heading: number;
  /** Round 10: the travel's speed (the asked one, or less toward a near target), its ramp out (shortened with it, the
   *  same deceleration) and the course's lead (1: round 9's). */
  speed: number;
  fadeOut: number;
  lead: number;
  /** Why round 9's curve did not serve, when another shape was flown (for the flight note); absent when it did. */
  instead?: string;
}

/** Why no banked curve: its reason, for the flight note (a refusal by design names itself). */
interface BankRefusal { why: string }

/**
 * The banked curve from `at` to `to`, or why not: the turn is under BANK_MIN_RADIANS (an ordinary pivot serves), the
 * curve would leave the bounds or meet a solid either way round, or it would overshoot the target.
 */
export function planBank(ask: BankAsk): BankPlan | BankRefusal {
  const direct = Math.atan2(ask.to.x - ask.at.x, ask.to.z - ask.at.z), first = turnBetween(ask.heading, direct);
  if (Math.abs(first) < BANK_MIN_RADIANS || ask.speed <= 0 || ask.rate <= 0) return { why: `the turn is under the banked curve's ${BANK_MIN_DEG} degrees` };
  const ways = Math.PI - Math.abs(first) < REVERSAL_EPS ? [first, first - Math.sign(first) * TAU] : [first];
  let why = '';
  for (const shape of SHAPES) {
    let whyHere = '';
    for (const way of ways) {
      const plan = aimed(ask, way, shape.speed, shape.lead);
      if ('bend' in plan) return why ? { ...plan, instead: why } : plan;
      whyHere ||= plan.why;
    }
    why ||= ways.length > 1 ? `${whyHere} (either way round)` : whyHere;
  }
  return { why: `${why}; no slower or course-led curve fits either` };
}

/**
 * The curve's displacement at unit speed with the course leading the heading: the course comes round over the first
 * `lead` of the turn (lead 1: bendArc, round 9's curve exactly; 0: the new course from the start).
 */
function ledArc(from: number, delta: number, duration: number, lead: number, ramp: Pick<Travel, 'fadeIn' | 'ease'> = { fadeIn: duration, ease: true }): Array<{ x: number; z: number }> {
  // `ramp`: the travel's own ramp in (a banked curve's is its turn, eased; round 11's cruise entry's is the in-edge).
  if (lead >= 1) return bendArc(ramp, from, delta, duration);
  const w: Travel = { x0: 0, z0: 0, dx: 0, dz: 0, speed: 1, start: 0, fadeIn: ramp.fadeIn, end: Math.max(ramp.fadeIn, duration) + 1, fadeOut: 0, ...(ramp.ease ? { ease: true } : {}) };
  const out = [{ x: 0, z: 0 }];
  let x = 0, z = 0;
  for (let k = 1; k <= BEND_SAMPLES; k++) {
    const u = (k - 0.5) / BEND_SAMPLES, a = ((k - 1) / BEND_SAMPLES) * duration, b = (k / BEND_SAMPLES) * duration;
    const h = from + delta * (lead <= 0 ? 1 : smooth(Math.min(1, u / lead))), d = travelled(w, b) - travelled(w, a);
    x += Math.sin(h) * d;
    z += Math.cos(h) * d;
    out.push({ x, z });
  }
  return out;
}

function aimed(ask: BankAsk, way: number, share: number, lead: number): BankPlan | BankRefusal {
  let delta = way;
  const speed = ask.speed * share, fadeOut = ask.fadeOut * share;
  const curve = (d: number) => {
    const duration = Math.max(Math.abs(d) / ask.rate, ask.minSeconds ?? 0);
    return { duration, arc: ledArc(ask.heading, d, duration, lead) };
  };
  for (let i = 0; i < AIM_PASSES; i++) {
    const { arc } = curve(delta), e = arc[BEND_SAMPLES]!;
    const aim = Math.atan2(ask.to.x - (ask.at.x + speed * e.x), ask.to.z - (ask.at.z + speed * e.z));
    delta += turnBetween(ask.heading + delta, aim); // the same way round, corrected
  }
  if (Math.abs(delta) < BANK_MIN_RADIANS) return { why: `aimed, the turn is under the banked curve's ${BANK_MIN_DEG} degrees` };
  const { duration, arc } = curve(delta);
  const pts = arc.map((p) => ({ x: ask.at.x + speed * p.x, z: ask.at.z + speed * p.z }));
  const end = pts[BEND_SAMPLES]!, rx = ask.to.x - end.x, rz = ask.to.z - end.z, rest = Math.hypot(rx, rz);
  // The straight part covers `rest` at full speed and its ramp out (half the ramp's length): it must have room for that.
  const straight = rest / speed - fadeOut / 2;
  if (straight < 0 || rest < 1e-6 || Math.abs(turnBetween(ask.heading + delta, Math.atan2(rx, rz))) > AIM_TOLERANCE) return { why: 'the target is too near to finish the curve (it would overshoot and come back)' };
  for (let k = 1; k <= BEND_SAMPLES; k++) {
    if (!ask.inBounds(pts[k]!)) return { why: 'the curve would carry it farther out of the flight bounds' };
    if (!ask.clear(pts[k - 1]!, pts[k]!, lead < 1)) return { why: 'the curve would meet a solid' };
  }
  if (!ask.clear(end, ask.to)) return { why: 'the way on from the curve meets a solid' };
  return { bend: { from: ask.heading, delta, duration, arc }, dx: rx / rest, dz: rz / rest, seconds: duration + straight, heading: ask.heading + delta, speed, fadeOut, lead };
}

/**
 * Round 11 (review r10: motion f3698 +179.9 deg, day f2874, the +90 deg cases): a cruise leg turned on the hover seam,
 * then flew its in-edge on the seam after. Now the turn is carried into the in-edge. The leg's travel keeps its own time
 * (the ramp in is the edge, then whole cycles, then the out-edge's ramp: the authored edges stay whole), and over the
 * turn the path follows the heading as it eases round. The turn spans at least the ramp in (the speed ramps with it, so
 * most of the turn is made at speed), at most the air turn rate. The speed is the cruise's own, exactly (the promoted
 * speed the wing beat was authored to). The straight part is aimed at the leg's planned end; the curve uses some of the
 * leg, so it ends a little short of that end (or past it), on the way there, and that end must pass the planner's own
 * checks of an end (`endOk`: the bounds, the landing area, the solids).
 */
export interface CruiseEntryAsk {
  at: { x: number; z: number };
  heading: number;
  /** The leg's planned end (where its straight cruise would have ended). */
  to: { x: number; z: number };
  /** The cruise speed, the in-edge's ramp in (s), the leg's time to its last seam (s), the out-edge's ramp (s), the air turn rate (rad/s). */
  speed: number;
  rampIn: number;
  seconds: number;
  rampOut: number;
  rate: number;
  inBounds: (p: { x: number; z: number }) => boolean;
  /** `turning`: the body is still turning along this segment while its course leads its heading (as BankAsk's). */
  clear: (a: { x: number; z: number }, b: { x: number; z: number }, turning?: boolean) => boolean;
  /**
   * Where the entry ends instead of the planned end (the curve used some of the leg): may it end there? The planner's own
   * checks of an end (the bounds, the landing area, the solids). Absent: inside `inBounds`.
   */
  endOk?: (p: { x: number; z: number }) => boolean;
}
export interface CruiseEntryPlan {
  /** The travel's curved start; its straight part's unit direction; the heading the turn ends on. */
  bend: Bend;
  dx: number;
  dz: number;
  heading: number;
  /** Where the leg ends: on the way to the planned end, short of it (or past it) by what the curve used. */
  end: { x: number; z: number };
  /** The course's lead (1: the path follows the heading; less: round 10's course-led shape, at a bound edge facing out). */
  lead: number;
}
/** The course leads an entry tries, nearest the heading-led curve first (bank.ts SHAPES' leads). */
const ENTRY_LEADS = [1, 0.75, 0.5, 0.25, 0];
/**
 * An entry that ends this near the leg's planned end (units) is taken at once; else the nearest that fits. The planned
 * end is what the next decisions are planned from (a cruise across's next start, the landing area): the motion story's
 * heading-led reversal ended 0.12 u off it, and the next cruise needed an 88 deg pivot and a drift to its start.
 */
const ENTRY_END_TOLERANCE = 0.05;

/** The cruise entry from `at` to the leg's end, or why it turns first (as before). */
export function planCruiseEntry(ask: CruiseEntryAsk): CruiseEntryPlan | BankRefusal {
  const direct = Math.atan2(ask.to.x - ask.at.x, ask.to.z - ask.at.z), first = turnBetween(ask.heading, direct);
  if (Math.abs(first) < BANK_MIN_RADIANS || ask.speed <= 0 || ask.rate <= 0 || ask.rampIn <= 0) return { why: `the turn is under the banked curve's ${BANK_MIN_DEG} degrees` };
  const ways = Math.PI - Math.abs(first) < REVERSAL_EPS ? [first, first - Math.sign(first) * TAU] : [first];
  // Every shape's geometry first (cheap: no solids), then the checks in the order of preference, the first that passes
  // taken (N9: a flight decision stays under a frame): the shapes that end within ENTRY_END_TOLERANCE of the plan in the
  // leads' order, then the rest nearest first.
  const all = ENTRY_LEADS.flatMap((lead) => ways.map((way) => entryShape(ask, way, lead)));
  const fits = all.filter((c): c is EntryShape => 'plan' in c);
  const near = fits.filter((c) => c.off <= ENTRY_END_TOLERANCE), far = fits.filter((c) => c.off > ENTRY_END_TOLERANCE).sort((a, b) => a.off - b.off);
  const why = new Map<EntryShape | BankRefusal, string>();
  for (const c of [...near, ...far]) {
    const failed = entryChecks(ask, c);
    if (!failed) return c.plan;
    why.set(c, failed);
  }
  // Why none: the first reason in the leads' order (the heading-led curve's own first).
  const first1 = all.map((c) => ('plan' in c ? why.get(c) : c.why)).find((w) => !!w) ?? 'no entry fits';
  return { why: `${first1}${ways.length > 1 ? ' (either way round)' : ''}; no course-led entry fits either` };
}

/** One entry shape's geometry: the plan, its samples, the curve's end and how far its end is from the planned one. */
interface EntryShape { plan: CruiseEntryPlan; pts: Array<{ x: number; z: number }>; from: { x: number; z: number }; off: number }

/** The checks an entry shape must pass (the bounds, its end, the solids along it), cheapest first; the reason it fails, or null. */
function entryChecks(ask: CruiseEntryAsk, c: EntryShape): string | null {
  const { pts, from, off, plan } = c, turning = plan.lead < 1;
  for (let k = 1; k <= BEND_SAMPLES; k++) if (!ask.inBounds(pts[k]!)) return 'the entry\'s curve would carry it farther out of the flight bounds';
  if (off > 1e-6 && !(ask.endOk ?? ask.inBounds)(plan.end)) return `the entry would end ${off.toFixed(2)} u off the leg's end, where it may not`;
  for (let k = 1; k <= BEND_SAMPLES; k++) if (!ask.clear(pts[k - 1]!, pts[k]!, turning)) return 'the entry\'s curve would meet a solid';
  if (!ask.clear(from, plan.end)) return 'the way on from the entry\'s curve meets a solid';
  return null;
}

function entryShape(ask: CruiseEntryAsk, way: number, lead: number): EntryShape | BankRefusal {
  const t: Travel = { x0: 0, z0: 0, dx: 0, dz: 0, speed: 1, start: 0, fadeIn: ask.rampIn, end: ask.seconds, fadeOut: ask.rampOut };
  const total = travelled(t, ask.seconds + ask.rampOut), wx = ask.to.x - ask.at.x, wz = ask.to.z - ask.at.z;
  const shape = (d: number) => {
    const duration = Math.max(Math.abs(d) / ask.rate, ask.rampIn), arc = ledArc(ask.heading, d, duration, lead, t);
    return { duration, arc, e: arc[BEND_SAMPLES]!, rest: total - travelled(t, duration) };
  };
  // The straight part aims from the curve's end at the planned end (the curve at the cruise speed, exactly).
  const speed = ask.speed;
  let delta = way;
  for (let i = 0; i < AIM_PASSES; i++) {
    const { e } = shape(delta);
    delta += turnBetween(ask.heading + delta, Math.atan2(wx - speed * e.x, wz - speed * e.z));
  }
  if (Math.abs(delta) < BANK_MIN_RADIANS) return { why: `aimed, the turn is under the banked curve's ${BANK_MIN_DEG} degrees` };
  const { duration, arc, rest } = shape(delta);
  // The turn ends before the leg's last seam (the curve never runs into the out-edge).
  if (rest <= 0 || duration > ask.seconds) return { why: 'the leg is too short to carry the turn into its in-edge' };
  // A course-led shape faces its course by the time the cruise is at full speed: its turn fits inside the ramp in (the
  // fly loop never flies sideways).
  if (lead < 1 && duration > ask.rampIn + 1e-9) return { why: `a course-led entry would reach the cruise speed before it faces its course (a ${Math.round(Math.abs(delta) / Math.PI * 180)} deg turn outlasts the ${ask.rampIn.toFixed(2)} s in-edge)` };
  const pts = arc.map((p) => ({ x: ask.at.x + speed * p.x, z: ask.at.z + speed * p.z })), from = pts[BEND_SAMPLES]!;
  const rx = ask.to.x - from.x, rz = ask.to.z - from.z, len = Math.hypot(rx, rz);
  if (len < 1e-9 || Math.abs(turnBetween(ask.heading + delta, Math.atan2(rx, rz))) > AIM_TOLERANCE) return { why: 'the leg is too short to carry the turn into its in-edge' };
  const dx = rx / len, dz = rz / len, end = { x: from.x + dx * speed * rest, z: from.z + dz * speed * rest };
  return { plan: { bend: { from: ask.heading, delta, duration, arc }, dx, dz, heading: ask.heading + delta, end, lead }, pts, from, off: Math.hypot(end.x - ask.to.x, end.z - ask.to.z) };
}
