/**
 * The jaw (the face card, step 2): the companion's mouth opens with its voice. A small life layer on the family's jaw
 * bone, like the breath: applied right after the mixer, under the turn layer and the gaze, and taken off before the
 * next mixer write.
 *
 * - Speaking with a live envelope (voiceEnvelope.ts: Pocket, Chatterbox): the jaw follows the level above a closed floor.
 * - Speaking with no audio graph (web-speech, mouth-only): the renderer's synthetic flap.
 * - Not speaking: it eases shut, exactly to the clip's own jaw.
 * - A clip that owns the jaw (a yawn) has it: the layer's share eases out and back, as the breath yields.
 *
 * The bone is the family's: `behaviour.jaw.bone`, else the look-at rig's `behaviour.lookAt.jaw` (D3: `Jaw`, a leaf under
 * `Head`). It opens about the model's left (D3's yawn opens 26.7° about the same axis, measured 2026-10-29). The numbers
 * are code defaults behind the optional `behaviour.jaw` block. Without a jaw bone there is no mouth, and it says so once.
 */
import * as THREE from 'three';
import { finite, isObj } from '../contracts/check.ts';
import { smoothToward } from '../speech/voiceEnvelope.ts';

/** What the jaw reads each frame: is a line playing, and the envelope's sample. */
export interface VoiceState {
  speaking: boolean; level: number; live: boolean;
  /** The line's planned end, epoch ms, once its last chunk is scheduled (voice.ts `onEndsAt`); absent until then, and for a voice that cannot tell. */
  endsAt?: number;
  /** The daemon's id of the line playing (a filler line is not the reply's); absent for a local line. */
  sayId?: string;
}

/** The line's timing the renderer knows (its say's id, its planned end once scheduled). */
export interface SayTiming { sayId?: string; endsAt?: number }
/** The VoiceState of one frame: the timing rides only while the line plays, and only the fields known (absent stays absent; an end of 0 or less is no end). */
export function voiceFrame(speaking: boolean, heard: { level: number; live: boolean }, timing: SayTiming = {}): VoiceState {
  const v: VoiceState = { speaking, level: heard.level, live: heard.live };
  if (speaking && timing.sayId !== undefined) v.sayId = timing.sayId;
  if (speaking && timing.endsAt !== undefined && Number.isFinite(timing.endsAt) && timing.endsAt > 0) v.endsAt = timing.endsAt;
  return v;
}

interface JawTuning {
  /** The jaw's turn at full open, degrees about the model's left (positive opens it down). */
  openDeg: number;
  /** Levels at or under this read as a closed mouth (the gaps between words); above, scaled to 0..1. */
  closedBelow: number;
  /** The open's time constant rising, seconds. */
  attackSeconds: number;
  /** The open's time constant falling, seconds (shut in a word gap, never a snap). */
  releaseSeconds: number;
  /** The synthetic flap's phase rate, radians per second (no audio graph). */
  flapRate: number;
}
/** The most a speaking jaw may open, degrees: speech, never a yawn (D3's yawn is 26.7°). */
export const MAX_JAW_DEG = 30;
export const JAW_DEFAULTS: Readonly<JawTuning> = Object.freeze({
  openDeg: 12,
  closedBelow: 0.08,
  attackSeconds: 0.03,
  releaseSeconds: 0.08,
  flapRate: 12,
});
/** How fast the layer's share eases out under a clip that owns the jaw (and back), seconds. */
const JAW_YIELD_S = 0.2;
/** An open under this is shut (0.01 of openDeg: invisible), so a quiet jaw is exactly the clip's. */
const SHUT_BELOW = 0.01;

/**
 * The synthetic lip-flap (the renderer's, for a voice with no audio graph): a syllabic open and close whose amplitude
 * varies, with brief near-closes for word gaps, so it reads as speech rather than a metronome. 0..0.95.
 */
export function syntheticFlap(phase: number): number {
  const flap = Math.abs(Math.sin(phase));
  const stress = 0.6 + 0.4 * Math.sin(phase * 0.43 + 1.3); // syllable emphasis
  const gap = 0.5 + 0.5 * Math.sin(phase * 0.19); // occasional word-gap closes
  return Math.min(0.95, Math.max(0, 0.08 + 0.9 * flap * Math.max(0.25, stress) * Math.max(0.18, gap)));
}

/** The jaw's target open, 0..1: the level when live, the flap when not, shut when not speaking. */
export function jawTarget(v: VoiceState, flap: number, closedBelow: number): number {
  if (!v.speaking) return 0;
  if (!v.live) return flap;
  return v.level <= closedBelow ? 0 : Math.min(1, (v.level - closedBelow) / (1 - closedBelow));
}

/** The optional `behaviour.jaw` block: each valid key overrides its default; a bad key keeps it and says why. */
export function readJawTuning(raw: unknown): { tuning: JawTuning; bone: string | null; errors: string[] } {
  const tuning: JawTuning = { ...JAW_DEFAULTS };
  if (raw === undefined) return { tuning, bone: null, errors: [] };
  if (!isObj(raw)) return { tuning, bone: null, errors: ['jaw must be an object'] };
  const errors: string[] = [];
  let bone: string | null = null;
  if (raw.bone !== undefined) {
    if (typeof raw.bone === 'string' && raw.bone.length) bone = raw.bone;
    else errors.push('jaw.bone must name a bone');
  }
  const take = (key: keyof JawTuning, ok: (v: number) => boolean, why: string): void => {
    const v = raw[key];
    if (v === undefined) return;
    if (finite(v) && ok(v)) tuning[key] = v;
    else errors.push(`jaw.${key} ${why}`);
  };
  take('openDeg', (v) => v > 0 && v <= MAX_JAW_DEG, `must be degrees in (0, ${MAX_JAW_DEG}]`);
  take('closedBelow', (v) => v >= 0 && v < 1, 'must be in [0, 1)');
  take('attackSeconds', (v) => v > 0, 'must be seconds > 0');
  take('releaseSeconds', (v) => v > 0, 'must be seconds > 0');
  take('flapRate', (v) => v > 0, 'must be radians per second > 0');
  return { tuning, bone, errors };
}

/** The open, eased: up at the attack, down at the release, the flap's phase running while it flaps. */
export class JawDriver {
  open = 0;
  private phase = 0;

  update(dt: number, v: VoiceState, t: JawTuning): number {
    if (v.speaking && !v.live) this.phase += dt * t.flapRate;
    const target = jawTarget(v, syntheticFlap(this.phase), t.closedBelow);
    this.open = smoothToward(this.open, target, dt, t.attackSeconds, t.releaseSeconds);
    if (target === 0 && this.open < SHUT_BELOW) this.open = 0;
    return this.open;
  }
}

type FaceLog = (level: 'info' | 'warn', msg: string) => void;
const AXIS: Record<'+z' | '-z' | '+x' | '-x', THREE.Vector3> = {
  '+z': new THREE.Vector3(0, 0, 1), '-z': new THREE.Vector3(0, 0, -1), '+x': new THREE.Vector3(1, 0, 0), '-x': new THREE.Vector3(-1, 0, 0),
};
const DEG = Math.PI / 180;
const qOpen = new THREE.Quaternion();

export class JawLayer {
  private readonly driver = new JawDriver();
  private readonly saved = new THREE.Quaternion();
  private applied = false;
  private share = 1;
  private angle = 0;

  private constructor(private readonly bone: THREE.Bone | THREE.Object3D, private readonly axis: THREE.Vector3, readonly tuning: JawTuning) {}

  /**
   * The jaw for a placed body, or null (no mouth) when the card names no jaw bone or the model lacks it: said once, here.
   * A bad `behaviour.jaw` key is said too, and its default used.
   */
  static for(card: { id: string; behaviour: object }, object: THREE.Object3D, forward: keyof typeof AXIS, log: FaceLog = () => undefined): JawLayer | null {
    const b = card.behaviour as Record<string, unknown>;
    const { tuning, bone: named, errors } = readJawTuning(b.jaw);
    if (errors.length) log('warn', `companion '${card.id}': jaw data refused (${errors.join('; ')}); the defaults instead`);
    const lookAt = isObj(b.lookAt) && typeof b.lookAt.jaw === 'string' && b.lookAt.jaw ? b.lookAt.jaw : null;
    const name = named ?? lookAt;
    if (!name) { log('info', `companion '${card.id}': no jaw bone named (behaviour.lookAt.jaw): no mouth movement when it speaks`); return null; }
    const bone = object.getObjectByName(name);
    if (!bone) { log('warn', `companion '${card.id}': the jaw bone '${name}' is not in the model: no mouth movement when it speaks`); return null; }
    // The model's left in the jaw's parent frame (at load): the jaw opens about the head's own lateral axis wherever the head points.
    const up = new THREE.Vector3(0, 1, 0), left = new THREE.Vector3().crossVectors(up, AXIS[forward]);
    const parent = new THREE.Quaternion();
    const chain: THREE.Object3D[] = [];
    for (let o = bone.parent; o && o !== object; o = o.parent) chain.push(o);
    for (let i = chain.length - 1; i >= 0; i--) parent.multiply(chain[i]!.quaternion);
    return new JawLayer(bone, left.applyQuaternion(parent.invert()).normalize(), tuning);
  }

  /** How open it is now, 0..1 (before the yield). */
  get open(): number { return this.driver.open; }
  /** The jaw's turn on the bone now, degrees (0: the clip's own jaw). */
  get angleDeg(): number { return this.angle; }

  /** Take the jaw off (the clip's pose comes back). */
  restore(): void {
    if (!this.applied) return;
    this.bone.quaternion.copy(this.saved);
    this.applied = false;
  }

  /** Put the last frame's jaw on again (after a restore: the tests compare with and without). */
  reapply(): void { this.turn(this.angle); }

  /** One frame: the voice now, and the bone channels the playing clip owns (a clip owning `jaw` has it). */
  update(dt: number, voice: VoiceState, owns: readonly string[]): void {
    const open = this.driver.update(dt, voice, this.tuning);
    const rate = dt / JAW_YIELD_S;
    this.share = owns.includes('jaw') ? Math.max(0, this.share - rate) : Math.min(1, this.share + rate);
    this.angle = this.tuning.openDeg * open * this.share;
    this.turn(this.angle);
  }

  private turn(deg: number): void {
    if (deg === 0) return;
    this.saved.copy(this.bone.quaternion);
    this.applied = true;
    this.bone.quaternion.premultiply(qOpen.setFromAxisAngle(this.axis, deg * DEG));
  }
}
