/**
 * The breathing additive (engine small life): a soft breath on the chest and shoulders under every clip, as data per
 * species (`behaviour.breath`): the bones, each one's rotation at the top of a breath (degrees about the model's axes),
 * and the range each breath's period is drawn from (never a fixed rhythm).
 *
 * It never fights a clip's own breath: each clip's own motion on each breath bone is measured once (its keys' largest
 * turn from its first), and a bone the playing clip already moves past `yieldAboveDeg` is left to the clip (its share
 * eases out over YIELD_FADE_S, and back when a clip that leaves it plays). It is not yielded to a clip's `owns`
 * (LOOK_AT.md: the breathing is on the spine). Applied right after the mixer, under the turn layer and the gaze.
 */
import * as THREE from 'three';
import { finite, isObj } from '../contracts/check.ts';
import type { WalkSpec } from '../companion/behaviour.ts';

/** The most a breath may turn a bone, degrees: a breath, never a gesture. */
const MAX_BREATH_DEG = 5;
/** How fast a bone's breath eases out (a clip breathing there) or back, seconds. */
const YIELD_FADE_S = 0.2;

/**
 * The breath reads at a stream's size (part 2, E3; L-F3: at 240 px twelve frames 0.2 s apart were identical
 * to the eye). A species' breath is sized for a companion seen at BREATH_READ_HEIGHT_PX or more; smaller on screen, the
 * stage scales it by `breathGain` (up to BREATH_MAX_GAIN), each bone still within MAX_BREATH_DEG. At 240 px it doubles:
 * D3's shoulders then move it about 3 px at the top of a breath (the engine's alone measured 1.5 px).
 */
export const BREATH_READ_HEIGHT_PX = 480;
export const BREATH_MAX_GAIN = 2.5;
export const breathGain = (heightPx: number): number =>
  !(heightPx > 0) ? BREATH_MAX_GAIN : Math.min(BREATH_MAX_GAIN, Math.max(1, BREATH_READ_HEIGHT_PX / heightPx));

/**
 * Each energy's breath: its period (a scale on the species' range) and its depth. Calm slower and shallower, Hyper
 * quicker and deeper; never a pant (no breath shorter than PANT_FLOOR_S). Engine defaults until the card carries them.
 */
interface BreathTempo { periodScale: number; depth: number }
export const BREATH_TEMPO: Readonly<Record<'calm' | 'lively' | 'hyper', Readonly<BreathTempo>>> = Object.freeze({
  calm: Object.freeze({ periodScale: 1.2, depth: 1 }),
  lively: Object.freeze({ periodScale: 1, depth: 1.1 }),
  hyper: Object.freeze({ periodScale: 0.8, depth: 1.2 }),
});
/** The quickest breath that is still a breath, seconds (a pant is quicker). */
export const PANT_FLOOR_S = 2.5;

interface BreathBone { pitchDeg?: number; rollDeg?: number; yawDeg?: number }
export interface BreathSpec {
  /** Each breath's period is drawn from this range, seconds. */
  periodSeconds: [number, number];
  /** Bone name → its turn at the top of a breath (degrees; pitch about the model's left, roll about its forward). */
  bones: Record<string, BreathBone>;
  /** A clip that moves a bone more than this (degrees) breathes there itself. */
  yieldAboveDeg: number;
}

export function validateBreath(raw: unknown, at = 'breath'): string[] {
  if (!isObj(raw)) return [`${at} must be an object`];
  const errors: string[] = [];
  const p = raw.periodSeconds;
  if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => finite(v) && v > 0) || p[0] > p[1]) errors.push(`${at}.periodSeconds must be [min, max] seconds, 0 < min <= max`);
  if (!finite(raw.yieldAboveDeg) || raw.yieldAboveDeg < 0) errors.push(`${at}.yieldAboveDeg must be degrees >= 0`);
  if (!isObj(raw.bones) || !Object.keys(raw.bones).length) errors.push(`${at}.bones must name at least one bone`);
  else for (const [name, b] of Object.entries(raw.bones)) {
    if (!isObj(b)) { errors.push(`${at}.bones.${name} must be an object`); continue; }
    for (const k of ['pitchDeg', 'rollDeg', 'yawDeg'] as const) {
      if (b[k] !== undefined && (!finite(b[k]) || Math.abs(b[k] as number) > MAX_BREATH_DEG)) errors.push(`${at}.bones.${name}.${k} must be within ±${MAX_BREATH_DEG}°`);
    }
  }
  return errors;
}

/** A clip's own motion on a bone: the largest turn of its rotation keys from its first, degrees (0 when it has none). */
function ownMotionDeg(clip: THREE.AnimationClip, bone: string): number {
  const tr = clip.tracks.find((t) => t.name === `${bone}.quaternion`);
  if (!tr || tr.values.length < 8) return 0;
  const q0 = new THREE.Quaternion().fromArray(tr.values, 0), q = new THREE.Quaternion();
  let max = 0;
  for (let i = 4; i < tr.values.length; i += 4) max = Math.max(max, q0.angleTo(q.fromArray(tr.values, i)));
  return (max * 180) / Math.PI;
}

const AXIS: Record<WalkSpec['forward'], THREE.Vector3> = {
  '+z': new THREE.Vector3(0, 0, 1), '-z': new THREE.Vector3(0, 0, -1), '+x': new THREE.Vector3(1, 0, 0), '-x': new THREE.Vector3(-1, 0, 0),
};
const DEG = Math.PI / 180;
interface Driven { name: string; bone: THREE.Object3D; chain: THREE.Object3D[]; turn: BreathBone; w: number; saved: THREE.Quaternion; applied: boolean; value: number }
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), parent = new THREE.Quaternion();

export class BreathLayer {
  private readonly driven: Driven[] = [];
  readonly missing: string[] = [];
  /** Clip → the bones it breathes on itself (measured once per clip). */
  private readonly own = new Map<string, Set<string>>();
  private phase = 0;
  private breath = 0;
  private period: number;
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly forward: THREE.Vector3;
  private readonly left: THREE.Vector3;

  constructor(object: THREE.Object3D, private readonly spec: BreathSpec, forward: WalkSpec['forward'], private readonly clips: ReadonlyMap<string, THREE.AnimationClip>, private readonly random: () => number = Math.random) {
    this.forward = AXIS[forward].clone();
    this.left = new THREE.Vector3().crossVectors(this.up, this.forward);
    for (const [name, turn] of Object.entries(spec.bones)) {
      const bone = object.getObjectByName(name);
      if (!bone) { this.missing.push(name); continue; }
      const chain: THREE.Object3D[] = [];
      for (let o = bone.parent; o && o !== object; o = o.parent) chain.push(o);
      this.driven.push({ name, bone, chain, turn, w: 1, saved: new THREE.Quaternion(), applied: false, value: 0 });
    }
    this.driven.sort((a, b) => a.chain.length - b.chain.length); // parents first
    this.period = this.draw();
  }

  /** Off (the governor's rest shed it): every bone's share eases out, as it does under a clip that breathes there. */
  setEnabled(on: boolean): void { this.on = on; }
  get enabled(): boolean { return this.on; }
  private on = true;

  /** The stage's size gain (breathGain): every bone's turn is scaled by it, each still within MAX_BREATH_DEG. */
  setGain(k: number): void { if (k > 0 && Number.isFinite(k)) this.gain = k; }
  /** The energy's tempo (BREATH_TEMPO): the next breath's period and every breath's depth. */
  setTempo(t: BreathTempo): void { if (t.periodScale > 0 && t.depth > 0) this.tempo = { ...t }; }
  private gain = 1;
  private tempo: BreathTempo = { periodScale: 1, depth: 1 };

  /** Where the breath is now: 0 at the bottom of a breath, 1 at its top. */
  get level(): number { return this.breath; }

  /** Take the breath off (the clip's pose comes back). */
  restore(): void {
    for (let i = this.driven.length - 1; i >= 0; i--) { const d = this.driven[i]!; if (d.applied) { d.bone.quaternion.copy(d.saved); d.applied = false; } }
  }

  /** Put the last frame's breath on again (after a restore: the tests compare with and without). */
  reapply(): void { for (const d of this.driven) this.turn(d, d.value); }

  /** One drawn frame under `clip` (the clip playing now). */
  update(dt: number, clip: string): void {
    this.phase += dt / this.period;
    while (this.phase >= 1) { this.phase -= 1; this.period = this.draw(); }
    const breath = (this.breath = (1 - Math.cos(2 * Math.PI * this.phase)) / 2); // 0 at the bottom of a breath, 1 at its top
    const own = this.ownFor(clip), rate = dt / YIELD_FADE_S;
    for (const d of this.driven) {
      d.w = own.has(d.name) || !this.on ? Math.max(0, d.w - rate) : Math.min(1, d.w + rate);
      d.value = breath * d.w;
      this.turn(d, d.value);
    }
  }

  private turn(d: Driven, k: number): void {
    if (k === 0) return;
    const t = d.turn, s = k * this.gain * this.tempo.depth;
    const deg = (v: number | undefined) => Math.max(-MAX_BREATH_DEG, Math.min(MAX_BREATH_DEG, (v ?? 0) * s)) * DEG;
    q1.setFromAxisAngle(this.up, deg(t.yawDeg)).multiply(q2.setFromAxisAngle(this.forward, deg(t.rollDeg))).multiply(q3.setFromAxisAngle(this.left, deg(t.pitchDeg)));
    parent.identity();
    for (let i = d.chain.length - 1; i >= 0; i--) parent.multiply(d.chain[i]!.quaternion);
    d.saved.copy(d.bone.quaternion);
    d.applied = true;
    d.bone.quaternion.premultiply(parent).premultiply(q1).premultiply(parent.invert());
  }

  private ownFor(clip: string): Set<string> {
    let s = this.own.get(clip);
    if (!s) {
      const c = this.clips.get(clip);
      s = new Set(c ? this.driven.filter((d) => ownMotionDeg(c, d.name) > this.spec.yieldAboveDeg).map((d) => d.name) : []);
      this.own.set(clip, s);
    }
    return s;
  }

  private draw(): number {
    const [lo, hi] = this.spec.periodSeconds;
    return (lo + (hi - lo) * this.random()) * (this.tempo?.periodScale ?? 1);
  }
}
