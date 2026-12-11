/**
 * The clock-driven tracks the companion's core moves along: eased turns and climbs, and straight travel whose
 * speed follows the locomotion clip's crossfade weight. Pure maths, shared by the walk (slice 2) and the flight
 * (slice 3); no three.js, no companion data.
 */

export const TAU = 2 * Math.PI;
/** Seconds within which a summed clock counts as ON a seam (far below one 60 fps frame). */
export const SEAM_EPS = 1e-6;
/** Smoothstep: zero speed at both ends, peak speed 1.5 x the mean at the middle. */
export const smooth = (u: number) => u * u * (3 - 2 * u);
/** The shortest signed angle from a to b. */
export const turnBetween = (a: number, b: number) => ((((b - a) % TAU) + 3 * Math.PI) % TAU) - Math.PI;

/**
 * A heading-frame vector (+z forward, +x to the side) as a ground-plane offset at heading `h`: the travel convention,
 * forward (0, 1) points along (sin h, cos h). Its inverse is the same at -h.
 */
export const headingOffset = (p: { x: number; z: number }, h: number) => ({ x: p.x * Math.cos(h) + p.z * Math.sin(h), z: -p.x * Math.sin(h) + p.z * Math.cos(h) });

/** A value eased (smoothstep) from `from` to `to`, starting at `start`, lasting `duration` seconds. */
export interface Eased { from: number; to: number; start: number; duration: number }

export function easedAt(track: Eased | null, fallback: number, t: number): number {
  if (!track) return fallback;
  const u = track.duration > 0 ? Math.min(1, Math.max(0, (t - track.start) / track.duration)) : 1;
  return track.from + (track.to - track.from) * smooth(u);
}

/** Seconds until a track is done (0 when there is none, or it is over). */
export const easedLeft = (track: Eased | null, t: number) => (track ? Math.max(0, track.start + track.duration - t) : 0);

/**
 * Straight travel from (x0, z0) along (dx, dz) at `speed`, from `start` to `end`. The speed ramps in over
 * `fadeIn` (the locomotion clip's crossfade in) and out over `fadeOut` after `end`, so nothing slides in a fade.
 */
export interface Travel {
  x0: number; z0: number; dx: number; dz: number; speed: number; start: number; fadeIn: number; end: number; fadeOut: number;
  /**
   * Round 6 rank 2 (walkBlend.ts): the speed follows a smoothstep through the fades instead of a straight ramp. The same
   * area (a smoothstep's mean is a half, as a ramp's), so every distance and leg length is unchanged; translation waits for
   * the push and lands on the stop with no jolt.
   */
  ease?: boolean;
  /**
   * Round 9 (review r8, the banked curve): over its first `bend.duration` seconds the travel's direction follows the eased
   * turn the heading makes (from `bend.from` by `bend.delta`, the same smoothstep as the machine's turn), so the body flies
   * along its heading as it comes round: a curve, then straight on along (dx, dz). `bend.arc` is the curve's ground-plane
   * displacement at unit speed, sampled evenly over the bend (bendArc); the speed and every distance are the travel's own.
   */
  bend?: Bend;
}

/** A travel's curved start (Travel.bend). */
export interface Bend { from: number; delta: number; duration: number; arc: ReadonlyArray<{ x: number; z: number }> }

/** Samples of a bend's arc (BEND_SAMPLES intervals): enough that the curve's chord error is far under a millimetre. */
export const BEND_SAMPLES = 48;

/**
 * A bend's arc at unit speed: the displacement after each of BEND_SAMPLES even steps of the bend, the direction at each
 * step's middle (the eased heading), the distance each step covers the travel's own weight over that step. Pure.
 */
export function bendArc(t: Pick<Travel, 'fadeIn' | 'ease'>, from: number, delta: number, duration: number): Array<{ x: number; z: number }> {
  const w: Travel = { x0: 0, z0: 0, dx: 0, dz: 0, speed: 1, start: 0, fadeIn: t.fadeIn, end: Math.max(t.fadeIn, duration) + 1, fadeOut: 0, ...(t.ease ? { ease: true } : {}) };
  const out = [{ x: 0, z: 0 }];
  let x = 0, z = 0;
  for (let k = 1; k <= BEND_SAMPLES; k++) {
    const a = ((k - 1) / BEND_SAMPLES) * duration, b = (k / BEND_SAMPLES) * duration;
    const h = from + delta * smooth((k - 0.5) / BEND_SAMPLES), d = travelled(w, b) - travelled(w, a);
    x += Math.sin(h) * d;
    z += Math.cos(h) * d;
    out.push({ x, z });
  }
  return out;
}

/** ∫₀ᵘ smooth: the eased ramp's area over a fraction u of it (1/2 at u = 1, as a straight ramp's). */
const smoothArea = (u: number) => u * u * u - (u * u * u * u) / 2;

/** Area under the travel weight from its start to time `at` (seconds at full speed). */
export function travelled(t: Travel, at: number): number {
  const s = at - t.start, L = t.end - t.start, fi = t.fadeIn, fo = t.fadeOut;
  if (s <= 0) return 0;
  if (s < fi) return t.ease ? fi * smoothArea(s / fi) : (s * s) / (2 * fi);
  if (s <= L) return fi / 2 + (s - fi);
  const tail = Math.min(s - L, fo);
  return fi / 2 + (L - fi) + tail - (t.ease ? (fo > 0 ? fo * smoothArea(tail / fo) : 0) : (tail * tail) / (2 * fo));
}

/** The distance a travel of whole `cycles` covers, its ramps included. */
export const legDistance = (speed: number, cycles: number, cycle: number, fadeIn: number, fadeOut: number) =>
  speed * (cycles * cycle - fadeIn / 2 + fadeOut / 2);

/** Whole cycles that best cover `want` units (at least 1). */
export const cyclesFor = (want: number, speed: number, cycle: number, fadeIn: number, fadeOut: number) =>
  Math.max(1, Math.round((want / speed + fadeIn / 2 - fadeOut / 2) / cycle));

/** Ground-plane position of a travel at time `at` (along its bend first, when it has one). */
export function travelAt(t: Travel | null, at: number): { x: number; z: number } {
  if (!t) return { x: 0, z: 0 };
  const b = t.bend;
  if (!b) {
    const d = t.speed * travelled(t, at);
    return { x: t.x0 + t.dx * d, z: t.z0 + t.dz * d };
  }
  const s = at - t.start;
  if (s <= 0) return { x: t.x0, z: t.z0 };
  if (s < b.duration) {
    const u = (s / b.duration) * BEND_SAMPLES, i = Math.min(BEND_SAMPLES - 1, Math.floor(u)), k = u - i, p = b.arc[i]!, q = b.arc[i + 1]!;
    return { x: t.x0 + t.speed * (p.x + (q.x - p.x) * k), z: t.z0 + t.speed * (p.z + (q.z - p.z) * k) };
  }
  const e = b.arc[BEND_SAMPLES]!, d = t.speed * (travelled(t, at) - travelled(t, t.start + b.duration));
  return { x: t.x0 + t.speed * e.x + t.dx * d, z: t.z0 + t.speed * e.z + t.dz * d };
}
