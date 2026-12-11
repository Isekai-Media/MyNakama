/**
 * Sway (the authoring pipeline's kit.js 196–212, ported): an idle body sway on top of every clip, the way a streamer's avatar never
 * stands dead still. Slow waves on the hips, spine, shoulders and head; full in a posture or an idle, less in a gait or a
 * move; the legs counter the hip tilt so the feet stay where the clip put them. On top, inertia: the feet stop first,
 * the chest keeps travelling and settles, the head after it (a damped spring on the chest's pitch, driven by how fast
 * the body's speed changes). The joint names are the quadruped families' (a joint the model lacks is skipped).
 */
import type { ClipKind, ManifestSway } from '@nakama/contracts/companion';
import type { BodyAxis, Pose } from './pose.ts';

/** The sway's level in a posture or an idle, and in anything else (a gait, a move). */
const SWAY_FULL = 1;
const SWAY_MOVING = 0.4;
/** How fast the level eases between the two, seconds (time constant). */
const SWAY_LEVEL_S = 0.4;
/** The sway's clock starts at a random point this far into its waves, seconds (two bodies never sway together). */
const SWAY_START_SPREAD_S = 20;
/** The longest step the inertia spring takes, seconds (a long frame does not throw it). */
const INERTIA_STEP_MAX_S = 0.05;
/** The most the chest leans, degrees. */
const INERTIA_LEAN_MAX_DEG = 9;
/** How much a stop throws the chest forward, and a start holds it back, per unit of deceleration (body scales a second²). */
const INERTIA_STOP_GAIN = 1.3;
const INERTIA_START_GAIN = 0.5;
/** The chest's spring: its frequency (radians a second) and damping ratio; the head's, after it. */
const INERTIA_CHEST_W = 9;
const INERTIA_CHEST_DAMPING = 0.42;
const INERTIA_HEAD_W = 6;
const INERTIA_HEAD_DAMPING = 0.5;
/** Under this, degrees of lean and head together, the inertia adds nothing. */
const INERTIA_MIN_DEG = 0.01;
/** The share of the lean each joint takes. */
const INERTIA_SHARE = 0.5;

/** One wave term: joint, body axis, gain (times the amount), which wave. */
type Wave = 's1' | 's2' | 's3' | 'br' | 'head';
const WAVES: readonly [string, BodyAxis, number, Wave][] = [
  ['Root', 'z', 1.6, 's1'], ['Thigh_L', 'z', -1.6, 's1'], ['Thigh_R', 'z', -1.6, 's1'],
  ['Spine1', 'z', 1.4, 's1'], ['Spine1', 'x', 0.8, 'br'], ['Spine2', 'z', -2.2, 's1'], ['Spine2', 'y', 2.6, 's3'],
  ['Neck1', 'z', -1.0, 's1'], ['Neck1', 'x', 1.4, 's2'], ['Head', 'z', 2.2, 'head'], ['Head', 'y', 2.4, 's3'],
  ['Shoulder_L', 'z', 1.3, 'br'], ['Shoulder_R', 'z', -1.3, 'br'], ['UpperArm_L', 'z', 1.2, 's2'], ['UpperArm_R', 'z', 1.2, 's2'],
];

export class SwayLayer {
  on: boolean;
  readonly amount: number;
  private t: number;
  private level = SWAY_FULL;
  private readonly inertia = { amount: 1, v: 0, lean: 0, vel: 0, head: 0, hvel: 0 };

  constructor(spec: ManifestSway, private readonly pose: Pose, random: () => number = Math.random) {
    this.amount = spec.amount;
    this.on = !!spec.amount;
    this.inertia.amount = spec.inertia ?? 1;
    this.t = random() * SWAY_START_SPREAD_S;
  }

  /** One frame, after the clip: `kind` is the clip's kind, `speed` the body's ground speed, `S` its body scale. */
  step(dt: number, kind: ClipKind | undefined, speed: number, S: number): void {
    if (!this.on || !this.amount || !dt) return;
    this.t += dt;
    const want = kind === 'posture' || kind === 'idle' ? SWAY_FULL : SWAY_MOVING;
    this.level += (want - this.level) * (1 - Math.exp(-dt / SWAY_LEVEL_S));
    const a = this.amount * this.level, t = this.t;
    const w: Record<Wave, number> = { s1: Math.sin(t * 0.9), s2: Math.sin(t * 1.37 + 1.1), s3: Math.sin(t * 0.53 + 0.4), br: Math.sin(t * 1.9), head: Math.sin(t * 0.9 + 0.7) };
    for (const [j, axis, gain, wave] of WAVES) this.pose.addTurn(j, axis, a * gain * w[wave]);
    const I = this.inertia, h = Math.min(dt, INERTIA_STEP_MAX_S), acc = (speed - I.v) / h / S;
    I.v = speed;
    const aim = Math.max(-INERTIA_LEAN_MAX_DEG, Math.min(INERTIA_LEAN_MAX_DEG, -acc * (acc < 0 ? INERTIA_STOP_GAIN : INERTIA_START_GAIN))) * I.amount;
    const cw = INERTIA_CHEST_W, hw = INERTIA_HEAD_W;
    I.vel += ((aim - I.lean) * cw * cw - 2 * INERTIA_CHEST_DAMPING * cw * I.vel) * h; I.lean += I.vel * h;
    I.hvel += ((I.lean - I.head) * hw * hw - 2 * INERTIA_HEAD_DAMPING * hw * I.hvel) * h; I.head += I.hvel * h;
    if (Math.abs(I.lean) + Math.abs(I.head) > INERTIA_MIN_DEG) {
      this.pose.addTurn('Spine1', 'x', I.lean * INERTIA_SHARE); this.pose.addTurn('Spine2', 'x', I.lean * INERTIA_SHARE);
      this.pose.addTurn('Neck1', 'x', (I.head - I.lean) * INERTIA_SHARE); this.pose.addTurn('Head', 'x', (I.head - I.lean) * INERTIA_SHARE);
    }
  }
}
