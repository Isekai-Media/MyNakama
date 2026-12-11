/**
 * Round 6 rank 2 (the review 2026-10-27, Lively 00:21-00:26 and chain 01:23-01:25): the walk's ends load and
 * release. No clip plays there (the engine crossfades the base loop and the walk), so two AUTHORED poses (the authoring tool's
 * `library/creatures/d3.walk-load.json`, solved with every paw planted) ride the fades as per-node deltas:
 *
 * - `load` on the stand→walk fade: it rises to its peak at `peakAt` of the fade, then releases into the stride. With
 *   `easeTravel` the travel's speed follows a smoothstep through the fade instead of a ramp (the same distance), so the
 *   body barely moves while it loads and translation comes on the push.
 * - `brake` on the walk→stand fade: it rises as the travel decelerates (smoothstep: the speed lands with no jolt) and
 *   is whole at the stop, the planted braking step, holds `holdSeconds`, then releases over `releaseSeconds`: the
 *   deceleration ends before the body is back at neutral.
 *
 * Per energy (`energies`): Calm loads and brakes smaller and releases slower, Hyper sharper. The deltas are glTF node
 * deltas (`node = clip × delta`, a rotation xyzw and a node-local translation), scaled by slerp from identity.
 * Pure: no three.js (walkBlendRig.ts puts them on the bones).
 */
import type { CompanionEnergy } from '../../director/directorSpec.ts';
import { smooth } from '../tracks.ts';

interface NodeDelta { rotation?: [number, number, number, number]; translation?: [number, number, number] }
export type PoseDeltas = Record<string, NodeDelta>;

export interface WalkBlendTiming {
  load: { peakAt: number; weight: number };
  brake: { holdSeconds: number; releaseSeconds: number; weight: number };
}

export interface WalkBlendSpec extends WalkBlendTiming {
  /** The travel's speed eases through the walk's fades (smoothstep, the same distance) instead of a straight ramp. */
  easeTravel: boolean;
  energies?: Partial<Record<CompanionEnergy, { load?: Partial<WalkBlendTiming['load']>; brake?: Partial<WalkBlendTiming['brake']> }>>;
  poses: { load: PoseDeltas; brake: PoseDeltas };
  /** Where the deltas were read (the proof glb and its hash): provenance, not used. */
  source?: { file: string; sha256: string };
  basis?: string;
}

/** A walk's timing as the machine runs it (its clock, seconds). */
interface WalkTiming { start: number; fadeIn: number; end: number; fadeOut: number }

/** A delta's rotation stays an adjustment: at most this many degrees (the authored load turns UpperArm 42.6 deg to keep the paws planted). */
const MAX_DELTA_DEG = 60;
/** And its translation at most this far (node units). */
const MAX_DELTA_TRANSLATION = 0.05;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const unit = (v: unknown) => fin(v) && v >= 0 && v <= 1;
const nums = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(fin);

function poseErrors(raw: unknown, name: string): string[] {
  if (!isObj(raw) || !Object.keys(raw).length) return [`behaviour.walk.blend.poses.${name} must map bone names to deltas`];
  const errors: string[] = [];
  for (const [bone, d] of Object.entries(raw)) {
    const at = `behaviour.walk.blend.poses.${name}.${bone}`;
    if (!isObj(d) || (d.rotation === undefined && d.translation === undefined)) { errors.push(`${at} needs a rotation or a translation`); continue; }
    if (d.rotation !== undefined) {
      if (!nums(d.rotation, 4) || Math.abs(Math.hypot(...d.rotation) - 1) > 1e-3) errors.push(`${at}.rotation must be a unit quaternion [x, y, z, w]`);
      else if (2 * Math.acos(Math.min(1, Math.abs(d.rotation[3]!))) > (MAX_DELTA_DEG * Math.PI) / 180) errors.push(`${at}.rotation turns more than ${MAX_DELTA_DEG} deg`);
    }
    if (d.translation !== undefined && (!nums(d.translation, 3) || Math.hypot(...d.translation) > MAX_DELTA_TRANSLATION)) errors.push(`${at}.translation must be [x, y, z] within ${MAX_DELTA_TRANSLATION}`);
  }
  return errors;
}

/** Schema check of `behaviour.walk.blend`. Every error. */
export function validateWalkBlend(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.walk.blend must be an object'];
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => { if (!ok) errors.push(`behaviour.walk.blend.${msg}`); };
  need(typeof raw.easeTravel === 'boolean', 'easeTravel must be true or false');
  const timing = (t: Record<string, unknown>, at: string, partial: boolean) => {
    const l = t.load, b = t.brake;
    const opt = (v: unknown, ok: (x: unknown) => boolean) => (partial && v === undefined) || ok(v);
    if (!partial || l !== undefined) need(isObj(l) && opt(l.peakAt, (x) => fin(x) && x > 0 && x < 1) && opt(l.weight, unit), `${at}load needs peakAt in (0, 1) and weight in [0, 1]`);
    if (!partial || b !== undefined) need(isObj(b) && opt(b.holdSeconds, (x) => fin(x) && x >= 0 && x <= 2) && opt(b.releaseSeconds, (x) => fin(x) && x > 0 && x <= 3) && opt(b.weight, unit),
      `${at}brake needs holdSeconds in [0, 2], releaseSeconds in (0, 3] and weight in [0, 1]`);
  };
  timing(raw, '', false);
  if (raw.energies !== undefined) {
    need(isObj(raw.energies) && Object.keys(raw.energies).every((k) => k === 'calm' || k === 'lively' || k === 'hyper'), 'energies keys must be calm, lively or hyper');
    for (const [k, v] of Object.entries(isObj(raw.energies) ? raw.energies : {})) {
      if (isObj(v)) timing(v, `energies.${k}.`, true);
      else need(false, `energies.${k} must be an object`);
    }
  }
  if (!isObj(raw.poses)) errors.push('behaviour.walk.blend.poses must hold load and brake');
  else errors.push(...poseErrors(raw.poses.load, 'load'), ...poseErrors(raw.poses.brake, 'brake'));
  return errors;
}

/** The timing under an energy (its entry merged over the base; absent: the base). */
export function blendTimingFor(spec: WalkBlendSpec, energy: CompanionEnergy | null): WalkBlendTiming {
  const e = energy ? spec.energies?.[energy] : undefined;
  return { load: { ...spec.load, ...e?.load }, brake: { ...spec.brake, ...e?.brake } };
}

/**
 * The two poses' weights at clock `t` for the last walk `w` (null: none): the load over the start fade (peaking at
 * `peakAt`), the brake from the stop fade's start, whole at the stop, held, then released. Exactly 0 outside them.
 */
export function walkBlendWeights(timing: WalkBlendTiming, w: WalkTiming | null, t: number): { load: number; brake: number } {
  if (!w) return { load: 0, brake: 0 };
  let load = 0, brake = 0;
  const s = t - w.start;
  if (w.fadeIn > 0 && s > 0 && s < w.fadeIn) {
    const u = s / w.fadeIn, p = timing.load.peakAt;
    load = timing.load.weight * (u < p ? smooth(u / p) : 1 - smooth((u - p) / (1 - p)));
  }
  const e = t - w.end, fo = Math.max(0, w.fadeOut), hold = timing.brake.holdSeconds, rel = timing.brake.releaseSeconds;
  if (e > 0) {
    if (e < fo) brake = smooth(e / fo);
    else if (e <= fo + hold) brake = 1;
    else if (e < fo + hold + rel) brake = 1 - smooth((e - fo - hold) / rel);
    brake *= timing.brake.weight;
  }
  return { load, brake };
}
