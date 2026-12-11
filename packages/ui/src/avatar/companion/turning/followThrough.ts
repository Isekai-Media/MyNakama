/**
 * Follow-through (the upgrade note's rank 5, 2026-11-02): motion travels through a turn now, but the body stopped dead
 * when a turn or a landing ended. Here the head, the tail and the wing tips carry on a little and settle.
 *
 * Each region (head, tail, wing tips) has a damped spring per axis (yaw, pitch) at rest at exactly 0. Three events kick
 * it, read from the motion the turn layer measures each frame:
 * - a turn ends (yaw, toward the turn): a turn of at least `turnEnd.minDegPerSecond` whose rate stays under
 *   `endDegPerSecond` for `endHoldSeconds`; scaled by the turn's rate up to `fullDegPerSecond`;
 * - a stop lands (pitch): travel of at least `stop.minUnitsPerSecond` that stays under `endUnitsPerSecond`;
 * - a landing completes (pitch): airborne one frame, grounded the next.
 * A kick is a velocity impulse sized so the response peaks at its degrees; the spring (under-damped) swings back once
 * and settles, landing on exactly 0. The numbers are the turn-feel spec's (turnFeel.ts `FollowThroughSpec`).
 * A region the playing clip owns (`owns`: head, tail, wings) fades out over `yieldSeconds` and back after; every region
 * does while an authored maneuver owns the body attitude (`attitudeOwned`, ruling R-A). No body,
 * leg or foot channel exists: a contact foot is never moved. Pure: no three.js; the actor puts it on the bones.
 */
import type { FollowThroughKick, FollowThroughSpec } from './turnFeel.ts';

const DEG = Math.PI / 180;
/** Fixed integration step (the turn layer's tail uses the same): the motion is the same at any frame rate. */
const SUB = 1 / 240;
/** Radians (0.006 deg) within which a spring at rest lands exactly on 0. */
const SETTLE = 1e-4;

/** One frame of the companion's motion, as the turn layer measured it. */
export interface FollowThroughSample {
  dt: number;
  /** The turn rate, rad/s (+ toward growing heading). */
  omega: number;
  /** The ground speed, units/s. */
  speed: number;
  airborne: boolean;
  /** The head channels the playing clip owns (the machine's `owns`). */
  owns: readonly string[];
  /** Ruling R-A: an authored maneuver owns the body attitude; every region fades out with the other attitude layers. */
  attitudeOwned?: boolean;
  /** This frame measured no motion of its own (the turn layer's skip: a turn clip handing its yaw to the heading): no event reads it. */
  held?: boolean;
}

/** The angles added now, radians, in the turn layer's signs (yaw toward growing heading, pitch nose up). */
export interface FollowThroughPose { headYaw: number; headPitch: number; tailYaw: number; tailPitch: number; wingTipYaw: number; wingTipPitch: number }
export type FollowThroughEvent = 'turnEnd' | 'stop' | 'landing';

export const FOLLOW_THROUGH_CHANNELS: ReadonlyArray<keyof FollowThroughPose> = Object.freeze(['headYaw', 'headPitch', 'tailYaw', 'tailPitch', 'wingTipYaw', 'wingTipPitch']);
const REGIONS = [['head', 'headDeg', 'head'], ['tail', 'tailDeg', 'tail'], ['wingTip', 'wingTipDeg', 'wings']] as const;

interface Spring { x: number; v: number }
/** Ends a phase once the signal stays quiet long enough, carrying the phase's peak (signed). */
interface Watch { peak: number; quiet: number }

export class FollowThrough {
  private readonly springs: Record<keyof FollowThroughPose, Spring>;
  private readonly weight = { head: 1, tail: 1, wingTip: 1 };
  private readonly turn: Watch = { peak: 0, quiet: 0 };
  private readonly travel: Watch = { peak: 0, quiet: 0 };
  private wasAirborne: boolean | null = null;
  private readonly k: number;
  private readonly c: number;
  /** The impulse that makes the response peak at 1 radian. */
  private readonly unitKick: number;
  private pose: FollowThroughPose = { headYaw: 0, headPitch: 0, tailYaw: 0, tailPitch: 0, wingTipYaw: 0, wingTipPitch: 0 };
  /** How many of each event fired (the film's and the pins' count). */
  readonly fired: Record<FollowThroughEvent, number> = { turnEnd: 0, stop: 0, landing: 0 };

  constructor(private readonly spec: FollowThroughSpec) {
    const w = 2 * Math.PI * spec.frequencyHz, z = spec.dampingRatio, wd = w * Math.sqrt(1 - z * z);
    this.k = w * w;
    this.c = 2 * z * w;
    // The unit impulse response e^(-z w t) sin(wd t) / wd peaks at tp = atan2(wd, z w) / wd.
    const tp = Math.atan2(wd, z * w) / wd;
    this.unitKick = wd / (Math.exp(-z * w * tp) * Math.sin(wd * tp));
    this.springs = Object.fromEntries(FOLLOW_THROUGH_CHANNELS.map((c) => [c, { x: 0, v: 0 }])) as Record<keyof FollowThroughPose, Spring>;
  }

  update(s: FollowThroughSample): Readonly<FollowThroughPose> {
    if (!(s.dt > 0)) return this.pose;
    if (!s.held) this.detect(s);
    for (const c of FOLLOW_THROUGH_CHANNELS) this.step(this.springs[c], s.dt);
    return (this.pose = this.weigh(s));
  }

  /** The three events, from this frame's measured motion. */
  private detect(s: FollowThroughSample): void {
    const t = this.spec.turnEnd, st = this.spec.stop;
    const turned = this.watch(this.turn, s.omega / DEG, t.endDegPerSecond, t.minDegPerSecond, t.endHoldSeconds, s.dt);
    if (turned !== null) this.fire('turnEnd', 'Yaw', t.yaw, Math.sign(turned) * Math.min(1, Math.abs(turned) / t.fullDegPerSecond));
    const stopped = this.watch(this.travel, s.speed, st.endUnitsPerSecond, st.minUnitsPerSecond, st.endHoldSeconds, s.dt);
    if (stopped !== null) this.fire('stop', 'Pitch', st.pitch, Math.min(1, stopped / st.fullUnitsPerSecond));
    if (this.wasAirborne === true && !s.airborne) this.fire('landing', 'Pitch', this.spec.landing.pitch, 1);
    this.wasAirborne = s.airborne;
  }

  /** Each region's springs, faded by what owns it, capped. */
  private weigh(s: FollowThroughSample): FollowThroughPose {
    const out = { ...this.pose };
    for (const [region, cap, owned] of REGIONS) {
      const target = s.attitudeOwned || s.owns.includes(owned) ? 0 : 1, step = s.dt / this.spec.yieldSeconds;
      this.weight[region] = target ? Math.min(1, this.weight[region] + step) : Math.max(0, this.weight[region] - step);
      const max = this.spec.maxDeg[cap] * DEG, wt = this.weight[region];
      for (const axis of ['Yaw', 'Pitch'] as const) {
        const x = this.springs[`${region}${axis}`].x;
        out[`${region}${axis}`] = wt === 0 || x === 0 ? 0 : Math.max(-max, Math.min(max, wt * x)) + 0;
      }
    }
    return out;
  }

  /** A phase above `start` ends when the signal stays under `end` for `hold`: returns its signed peak then, else null. */
  private watch(w: Watch, value: number, end: number, start: number, hold: number, dt: number): number | null {
    if (Math.abs(value) >= end) {
      w.quiet = 0;
      if (Math.abs(value) > Math.abs(w.peak)) w.peak = value;
      return null;
    }
    if (w.peak === 0) return null;
    w.quiet += dt;
    if (w.quiet + 1e-9 < hold) return null;
    const peak = w.peak;
    w.peak = 0; w.quiet = 0;
    return Math.abs(peak) >= start ? peak : null;
  }

  private fire(event: FollowThroughEvent, axis: 'Yaw' | 'Pitch', kick: FollowThroughKick, scale: number): void {
    if (scale === 0) return;
    this.fired[event]++;
    for (const [region, cap] of REGIONS) this.springs[`${region}${axis}`].v += kick[cap] * DEG * scale * this.unitKick;
  }

  /** Semi-implicit Euler in fixed small steps toward 0; exactly 0 once settled. */
  private step(s: Spring, dt: number): void {
    if (s.x === 0 && s.v === 0) return;
    const n = Math.max(1, Math.ceil(dt / SUB - 1e-9)), h = dt / n;
    for (let i = 0; i < n; i++) {
      s.v += (-this.k * s.x - this.c * s.v) * h;
      s.x += s.v * h;
    }
    if (Math.abs(s.x) < SETTLE && Math.abs(s.v) < SETTLE * 10) { s.x = 0; s.v = 0; }
  }
}
