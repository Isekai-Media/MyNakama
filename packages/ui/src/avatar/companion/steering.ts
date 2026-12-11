/**
 * Steering: a body travelling a path turns at a limited rate and a limited turn
 * acceleration, so its path is smoothed to a turn radius of at least max(minRadius, v / rate): it never rotates on the
 * spot while it moves. Pure maths, integrated in fixed sub-steps, so the trace does not depend on the frame rate.
 * The scripted demo paths (circle, figure-eight) of the side-by-side are built here too. No three.js.
 */
import type { RoamBounds, TurningSpec } from './behaviour.ts';
import { inRoam } from './behaviour.ts';
import { TAU, turnBetween } from './tracks.ts';

export type SteeringSpec = TurningSpec['steering'];
type DemoSpec = NonNullable<TurningSpec['demo']>;

const DEG = Math.PI / 180;
/** Fixed integration step, seconds: the trace is the same at 30, 60 or 144 fps. */
const SUB = 1 / 240;
const SAMPLES = 720;
/** Pure-pursuit lookahead: this many seconds of travel ahead on the path, at least LOOK_MIN units. */
const LOOK_SECONDS = 0.3, LOOK_MIN = 0.05;
/** How far along the path (units) the nearest-point search looks: never jumps to another branch of a figure-eight. */
const SEARCH_AHEAD = 0.06;

/** The widest turn a body at speed `v` may make: the turn rate caps omega, and the radius is at least minRadius. */
const maxTurnRate = (s: SteeringSpec, v: number) => Math.min(s.turnDegPerSecond * DEG, v / s.minRadius);
/** The tightest turn radius at speed `v` (it grows with speed). */
export const minTurnRadius = (s: SteeringSpec, v: number) => Math.max(s.minRadius, v / (s.turnDegPerSecond * DEG));

/** A closed path around the anchor, sampled by arc length (model units). */
export class LoopPath {
  readonly length: number;
  private readonly cum: number[];
  constructor(private readonly xs: number[], private readonly zs: number[]) {
    this.cum = [0];
    for (let i = 1; i <= xs.length; i++) {
      const a = (i - 1) % xs.length, b = i % xs.length;
      this.cum.push(this.cum[i - 1]! + Math.hypot(xs[b]! - xs[a]!, zs[b]! - zs[a]!));
    }
    this.length = this.cum[xs.length]!;
  }

  /** The point at arc length `s` (wraps around the loop). */
  at(s: number): { x: number; z: number } {
    const u = ((s % this.length) + this.length) % this.length;
    let lo = 0, hi = this.xs.length;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.cum[mid]! <= u) lo = mid; else hi = mid; }
    const b = (lo + 1) % this.xs.length, seg = this.cum[lo + 1]! - this.cum[lo]!;
    const k = seg > 0 ? (u - this.cum[lo]!) / seg : 0;
    return { x: this.xs[lo]! + (this.xs[b]! - this.xs[lo]!) * k, z: this.zs[lo]! + (this.zs[b]! - this.zs[lo]!) * k };
  }

  /** Arc length of the nearest point to (x, z) within [from, from + ahead] along the path (never backwards). */
  nearest(x: number, z: number, from: number, ahead = SEARCH_AHEAD): number {
    let best = from, bestD = Infinity;
    const step = this.length / this.xs.length / 2;
    for (let s = from; s <= from + ahead; s += step) {
      const p = this.at(s), d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  /** Every sample (for bounds checks). */
  points(): Array<{ x: number; z: number }> { return this.xs.map((x, i) => ({ x, z: this.zs[i]! })); }
}

/**
 * The demo path, starting at the anchor along the rest heading: `circle` is one loop of `radius` that curves one way;
 * `figure8` is two loops of `radius`, one each way, meeting at the anchor (the turn reverses there).
 */
export function demoPath(demo: DemoSpec, restHeading: number): LoopPath {
  const r = demo.radius, xs: number[] = [], zs: number[] = [];
  const fx = Math.sin(restHeading), fz = Math.cos(restHeading); // forward
  const sx = Math.cos(restHeading), sz = -Math.sin(restHeading); // the side the heading turns toward as it grows
  const put = (side: number, fwd: number) => { xs.push(side * sx + fwd * fx); zs.push(side * sz + fwd * fz); };
  const lobes = demo.path === 'circle' ? [1] : [1, -1];
  const n = SAMPLES / lobes.length;
  for (const way of lobes) for (let i = 0; i < n; i++) { const u = (TAU * i) / n; put(way * r * (1 - Math.cos(u)), r * Math.sin(u)); }
  return new LoopPath(xs, zs);
}

/** Why the demo path cannot run in `bounds` at speed `v`, or null when it fits. */
export function demoRefused(demo: DemoSpec, steering: SteeringSpec, v: number, bounds: RoamBounds, restHeading: number): string | null {
  const need = minTurnRadius(steering, v);
  if (demo.radius < need) return `its radius ${demo.radius} is tighter than the steering allows at the walk's speed (${need.toFixed(3)} u)`;
  const out = demoPath(demo, restHeading).points().find((p) => !inRoam(bounds, p.x, p.z));
  return out ? `the ${demo.path} of radius ${demo.radius} leaves the walk bounds (at ${out.x.toFixed(2)}, ${out.z.toFixed(2)})` : null;
}

/**
 * A body steering along a loop at a constant cruise speed (ramped in over `fadeIn`, like a locomotion crossfade):
 * pure pursuit of a point a little ahead on the path, its turn rate clamped by `maxTurnRate` and slewed by the turn
 * acceleration, so the heading never snaps and the radius never drops below the minimum. The state integrates in fixed
 * sub-steps; what it reports is that state carried on to the exact time asked (so no frame gets an uneven share).
 */
export class PathSteer {
  /** Turn rate now, radians per second (positive = heading growing). */
  omega = 0;
  private px: number;
  private pz: number;
  private ph: number;
  private s = 0;
  /** Sub-steps integrated so far, and the time asked for (seconds since the start). */
  private steps = 0;
  private time = 0;

  constructor(private readonly path: LoopPath, private readonly spec: SteeringSpec, private readonly cruise: number, private readonly fadeIn: number,
    from: { x: number; z: number; heading: number }) {
    this.px = from.x;
    this.pz = from.z;
    this.ph = from.heading;
    this.s = path.nearest(from.x, from.z, 0, path.length);
  }

  /** The time past the last sub-step, seconds (under one sub-step). */
  private get carry(): number { return Math.max(0, this.time - this.steps * SUB); }
  get heading(): number { return this.ph + this.omega * this.carry; }
  get x(): number { return this.px + Math.sin(this.ph) * this.speedAt(this.steps * SUB) * this.carry; }
  get z(): number { return this.pz + Math.cos(this.ph) * this.speedAt(this.steps * SUB) * this.carry; }
  /** Speed now (units per second). */
  get speed(): number { return this.speedAt(this.time); }
  private speedAt(t: number): number { return this.cruise * Math.min(1, this.fadeIn > 0 ? t / this.fadeIn : 1); }

  step(dt: number): void {
    this.time += Math.max(0, dt);
    const due = Math.floor(this.time / SUB + 1e-6);
    while (this.steps < due) this.sub();
  }

  private sub(): void {
    this.steps++;
    const v = this.speedAt(this.steps * SUB);
    this.s = this.path.nearest(this.px, this.pz, this.s);
    const look = Math.max(LOOK_MIN, v * LOOK_SECONDS);
    const target = this.path.at(this.s + look);
    const alpha = turnBetween(this.ph, Math.atan2(target.x - this.px, target.z - this.pz));
    const cap = maxTurnRate(this.spec, v), slew = this.spec.turnAccelDegPerSecond2 * DEG * SUB;
    const want = Math.max(-cap, Math.min(cap, (2 * v * Math.sin(alpha)) / look));
    this.omega += Math.max(-slew, Math.min(slew, want - this.omega));
    this.ph += this.omega * SUB;
    this.px += Math.sin(this.ph) * v * SUB;
    this.pz += Math.cos(this.ph) * v * SUB;
  }
}
