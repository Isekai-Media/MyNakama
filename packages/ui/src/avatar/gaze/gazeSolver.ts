/**
 * The look-at layer's core (docs/engine/contracts/LOOK_AT.md, frozen): pure maths, no three.js; gazeRig.ts puts its
 * angles on the bones the species' `behaviour.lookAt` names.
 *
 * Each frame it takes the wanted gaze relative to the body (yaw toward +X, pitch down, roll toward the companion's
 * right; radians) and:
 * - drops it to rest when the target is far beyond the chain's and the eyes' reach (never an over-rotation);
 * - turns the chain toward it no faster than `maxDegPerSecond.head`, eased (a critically damped follow: no snaps);
 * - splits yaw and pitch over the neck chain and the head by share; the roll (a tilt when spoken to) rides the head;
 * - clamps each joint's SUM with the turn layer's lead by that joint's limits (the gaze gives way to the turn);
 * - aims the eyes at what the chain did not reach, inside their limits, at `maxDegPerSecond.eyes`;
 * - yields: a clip that owns `head` or `eyes` fades that channel to zero over `yieldFadeSeconds`, and back after.
 */
import { LOOK_AT_PIN, type LookAtRig } from '../contracts/lookAt.ts';

const DEG = Math.PI / 180;
/**
 * Past the whole reach by more than this, the target is behind it: the gaze drops to rest (the director may turn the
 * body). Short of it (beside it: a cursor at its own depth is about 90 deg off a head facing the viewer) the chain turns
 * as far as it reaches, toward it.
 */
export const DROP_BEYOND_REACH_DEG = 75;
/** The chain's and the eyes' easing, seconds (a critically damped follow). */
const HEAD_SMOOTH_S = 0.25, EYES_SMOOTH_S = 0.06;

interface GazeJointLimits { bone: string; share: number; yaw: [number, number]; pitch: [number, number]; roll: [number, number] }
export interface GazeRig {
  /** The neck chain from the body, then the head (last). Radians. */
  joints: GazeJointLimits[];
  eyes: { left: string; right: string; yaw: [number, number]; pitch: [number, number] } | null;
  /** Radians per second. */
  maxHead: number;
  maxEyes: number;
  yieldFade: number;
}

const rad = ([a, b]: [number, number]): [number, number] => [a * DEG, b * DEG];

export function resolveGazeRig(r: LookAtRig): GazeRig {
  const joint = (j: LookAtRig['head']): GazeJointLimits => ({ bone: j.bone, share: j.share, yaw: rad(j.yawDeg), pitch: rad(j.pitchDeg), roll: rad(j.rollDeg) });
  const d = LOOK_AT_PIN.defaultMaxDegPerSecond;
  return {
    joints: [...(r.neck ?? []).map(joint), joint(r.head)],
    eyes: r.eyes ? { left: r.eyes.left, right: r.eyes.right, yaw: rad(r.eyes.yawDeg), pitch: rad(r.eyes.pitchDeg) } : null,
    maxHead: (r.maxDegPerSecond?.head ?? d.head) * DEG,
    maxEyes: (r.maxDegPerSecond?.eyes ?? d.eyes) * DEG,
    yieldFade: r.yieldFadeSeconds ?? LOOK_AT_PIN.yieldFadeSeconds.default,
  };
}

export interface GazeAim { yaw: number; pitch: number; roll: number }
interface JointOffset { yaw: number; pitch: number; roll: number }
export interface GazeOut { joints: JointOffset[]; eyes: { yaw: number; pitch: number } | null }

interface Follow { v: number; d: number }
const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/** A critically damped follow over `smooth` seconds whose speed never passes `maxRate` (units per second). */
function follow(s: Follow, target: number, smooth: number, maxRate: number, dt: number): void {
  const w = 2 / smooth, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = s.v - target, temp = (s.d + w * change) * dt;
  const d = (s.d - w * temp) * e;
  let v = target + (change + temp) * e;
  const step = Math.max(-maxRate * dt, Math.min(maxRate * dt, v - s.v));
  v = s.v + step;
  s.d = Math.max(-maxRate, Math.min(maxRate, d));
  s.v = v;
  if (Math.abs(s.v - target) < 1e-9 && Math.abs(s.d) < 1e-8) { s.v = target; s.d = 0; }
}

export class GazeSolver {
  private readonly yaw: Follow = { v: 0, d: 0 };
  private readonly pitch: Follow = { v: 0, d: 0 };
  private readonly roll: Follow = { v: 0, d: 0 };
  private readonly eyeYaw: Follow = { v: 0, d: 0 };
  private readonly eyePitch: Follow = { v: 0, d: 0 };
  private wHead = 1;
  private wEyes = 1;
  /** The chain's whole reach (radians, each side) and the eyes'. */
  private readonly reach: { yaw: [number, number]; pitch: [number, number] };

  constructor(private readonly rig: GazeRig) {
    const sum = (k: 'yaw' | 'pitch'): [number, number] => [rig.joints.reduce((a, j) => a + j[k][0], 0), rig.joints.reduce((a, j) => a + j[k][1], 0)];
    this.reach = { yaw: sum('yaw'), pitch: sum('pitch') };
  }

  /**
   * One frame. `aim` null: no target (rest). `owns`: the channels the clip playing now owns. `turn`: the turn layer's
   * yaw on each joint now (radians, the same order as the rig's joints), which shares the joint's limits.
   */
  update(dt: number, aim: GazeAim | null, owns: readonly string[], turn: readonly number[]): GazeOut {
    const r = this.rig;
    const a = aim && !this.behind(aim) ? aim : { yaw: 0, pitch: 0, roll: 0 };
    const head = r.joints[r.joints.length - 1]!;
    follow(this.yaw, clamp(a.yaw, this.reach.yaw), HEAD_SMOOTH_S, r.maxHead, dt);
    follow(this.pitch, clamp(a.pitch, this.reach.pitch), HEAD_SMOOTH_S, r.maxHead, dt);
    follow(this.roll, clamp(a.roll, head.roll), HEAD_SMOOTH_S, r.maxHead, dt);
    // The yield: each channel's weight moves linearly toward 0 (owned) or 1 over the fade.
    const rate = dt / Math.max(1e-6, r.yieldFade);
    this.wHead = owns.includes('head') ? Math.max(0, this.wHead - rate) : Math.min(1, this.wHead + rate);
    this.wEyes = owns.includes('eyes') ? Math.max(0, this.wEyes - rate) : Math.min(1, this.wEyes + rate);
    let reached = 0, reachedPitch = 0;
    const joints = r.joints.map((j, i) => {
      const t = turn[i] ?? 0;
      const yaw = clamp(t + j.share * this.yaw.v, j.yaw) - t;
      const pitch = clamp(j.share * this.pitch.v, j.pitch);
      const roll = j === head ? clamp(this.roll.v, j.roll) : 0;
      reached += (yaw + t) * this.wHead + t * (1 - this.wHead);
      reachedPitch += pitch * this.wHead;
      return { yaw: yaw * this.wHead, pitch: pitch * this.wHead, roll: roll * this.wHead };
    });
    let eyes: GazeOut['eyes'] = null;
    if (r.eyes) {
      // The eyes take what the head did not reach (toward the wanted gaze, not the eased one: they lead the head).
      follow(this.eyeYaw, clamp(a.yaw - reached, r.eyes.yaw), EYES_SMOOTH_S, r.maxEyes, dt);
      follow(this.eyePitch, clamp(a.pitch - reachedPitch, r.eyes.pitch), EYES_SMOOTH_S, r.maxEyes, dt);
      eyes = { yaw: this.eyeYaw.v * this.wEyes, pitch: this.eyePitch.v * this.wEyes };
    }
    return { joints, eyes };
  }

  /** Far past the whole reach (the chain's and the eyes'): behind it, so no gaze at all. */
  private behind(a: GazeAim): boolean {
    const e = this.rig.eyes, drop = DROP_BEYOND_REACH_DEG * DEG;
    const hi = this.reach.yaw[1] + (e ? e.yaw[1] : 0) + drop, lo = this.reach.yaw[0] + (e ? e.yaw[0] : 0) - drop;
    return a.yaw > hi || a.yaw < lo;
  }
}
