/**
 * The LOOK-AT contract (docs/engine/contracts/LOOK_AT.md): the bone roles and shapes a rig maps for live gaze,
 * per-joint limits, the channels a clip may `own` (the yield rule) and the gaze targets. Species-agnostic: a species
 * maps roles to its bones as data in its own package (`behaviour.lookAt` in its creature card).
 */
import { isObj, named, finite, oneOf, rangeWithin } from './check.ts';

export const LOOK_AT_PIN = {
  contract: 'look-at',
  version: 1,
  roles: ['neck', 'head', 'eyeLeft', 'eyeRight', 'lidLeft', 'lidRight', 'jaw'],
  shapes: ['blink', 'blinkLeft', 'blinkRight', 'browRaise', 'browFurrow'],
  channels: ['head', 'eyes', 'lids', 'brows', 'jaw'],
  roleChannel: { neck: 'head', head: 'head', eyeLeft: 'eyes', eyeRight: 'eyes', lidLeft: 'lids', lidRight: 'lids', jaw: 'jaw' },
  shapeChannel: { blink: 'lids', blinkLeft: 'lids', blinkRight: 'lids', browRaise: 'brows', browFurrow: 'brows' },
  jointCeilingDeg: { yaw: 60, pitch: 45, roll: 30 },
  eyeCeilingDeg: { yaw: 45, pitch: 30 },
  defaultMaxDegPerSecond: { head: 120, eyes: 600 },
  yieldFadeSeconds: { default: 0.2, max: 1 },
  targets: ['mouse', 'user', 'camera', 'point', 'none'],
  mouseRecentSeconds: 2,
} as const;

type LookAtShape = (typeof LOOK_AT_PIN.shapes)[number];

/** One joint of the neck chain, or the head: its part of the turn and the limits of the engine's offset on it. */
interface GazeJoint {
  bone: string;
  /** Its share of the turn; the neck's and head's shares sum to 1. */
  share: number;
  yawDeg: [number, number];
  pitchDeg: [number, number];
  rollDeg: [number, number];
}

export interface LookAtRig {
  /** Ordered from the body to the head. */
  neck?: GazeJoint[];
  head: GazeJoint;
  eyes?: { left: string; right: string; yawDeg: [number, number]; pitchDeg: [number, number] };
  lids?: { left: string; right: string };
  /** Morph target names the mesh holds. */
  shapes?: Partial<Record<LookAtShape, string>>;
  jaw?: string;
  maxDegPerSecond?: { head?: number; eyes?: number };
  yieldFadeSeconds?: number;
}

const SHARE_TOLERANCE = 1e-6;

function validateJoint(raw: unknown, at: string, bones: string[]): string[] {
  if (!isObj(raw)) return [`${at} must be an object`];
  const errors: string[] = [];
  if (!named(raw.bone)) errors.push(`${at}.bone must name a bone`);
  else bones.push(raw.bone);
  if (!finite(raw.share) || raw.share <= 0 || raw.share > 1) errors.push(`${at}.share must be in (0, 1]`);
  const c = LOOK_AT_PIN.jointCeilingDeg;
  for (const [key, ceil] of [['yawDeg', c.yaw], ['pitchDeg', c.pitch], ['rollDeg', c.roll]] as const) {
    if (!rangeWithin(raw[key], -ceil, ceil, 0)) errors.push(`${at}.${key} must be [min, max] holding 0, within ±${ceil}°`);
  }
  return errors;
}

/** Schema and rule check of a species' look-at mapping. Returns every error. */
export function validateLookAtRig(raw: unknown): string[] {
  if (!isObj(raw)) return ['lookAt must be an object'];
  const errors: string[] = [];
  const bones: string[] = [];
  let shares = 0;
  if (raw.neck !== undefined) {
    if (!Array.isArray(raw.neck)) errors.push('lookAt.neck must be a list, from the body to the head');
    else raw.neck.forEach((j, i) => {
      errors.push(...validateJoint(j, `lookAt.neck[${i}]`, bones));
      if (isObj(j) && finite(j.share)) shares += j.share;
    });
  }
  if (raw.head === undefined) errors.push('lookAt.head is required');
  else {
    errors.push(...validateJoint(raw.head, 'lookAt.head', bones));
    if (isObj(raw.head) && finite(raw.head.share)) shares += raw.head.share;
  }
  if (Math.abs(shares - 1) > SHARE_TOLERANCE) errors.push(`lookAt shares of the neck and head must sum to 1 (they sum to ${shares})`);

  if (raw.eyes !== undefined) {
    const e = raw.eyes;
    if (!isObj(e) || !named(e.left) || !named(e.right)) errors.push('lookAt.eyes needs both a left and a right bone');
    else bones.push(e.left, e.right);
    const c = LOOK_AT_PIN.eyeCeilingDeg;
    if (isObj(e)) for (const [key, ceil] of [['yawDeg', c.yaw], ['pitchDeg', c.pitch]] as const) {
      if (!rangeWithin(e[key], -ceil, ceil, 0)) errors.push(`lookAt.eyes.${key} must be [min, max] holding 0, within ±${ceil}°`);
    }
  }
  if (raw.lids !== undefined) {
    if (!isObj(raw.lids) || !named(raw.lids.left) || !named(raw.lids.right)) errors.push('lookAt.lids needs both a left and a right bone');
    else bones.push(raw.lids.left, raw.lids.right);
  }
  if (raw.jaw !== undefined) {
    if (!named(raw.jaw)) errors.push('lookAt.jaw must name a bone');
    else bones.push(raw.jaw);
  }
  if (raw.shapes !== undefined) {
    if (!isObj(raw.shapes)) errors.push('lookAt.shapes must map shape roles to morph target names');
    else for (const [k, v] of Object.entries(raw.shapes)) {
      if (!oneOf(LOOK_AT_PIN.shapes, k)) errors.push(`lookAt.shapes.${k} is not a shape role (${LOOK_AT_PIN.shapes.join(', ')})`);
      else if (!named(v)) errors.push(`lookAt.shapes.${k} must name a morph target`);
    }
  }
  if (raw.maxDegPerSecond !== undefined) {
    const m = raw.maxDegPerSecond;
    if (!isObj(m)) errors.push('lookAt.maxDegPerSecond must be { head, eyes }');
    else for (const k of ['head', 'eyes'] as const) {
      if (m[k] !== undefined && (!finite(m[k]) || m[k] <= 0)) errors.push(`lookAt.maxDegPerSecond.${k} must be > 0`);
    }
  }
  if (raw.yieldFadeSeconds !== undefined) {
    const f = raw.yieldFadeSeconds;
    if (!finite(f) || f <= 0 || f > LOOK_AT_PIN.yieldFadeSeconds.max) errors.push(`lookAt.yieldFadeSeconds must be in (0, ${LOOK_AT_PIN.yieldFadeSeconds.max}]`);
  }
  const seen = new Set<string>();
  for (const b of bones) {
    if (seen.has(b)) errors.push(`lookAt maps bone ${b} twice`);
    seen.add(b);
  }
  return errors;
}

/** A clip row's `owns`: a list of the published channels. */
export function validateOwns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['owns must be a list of channels'];
  return raw.filter((c) => !oneOf(LOOK_AT_PIN.channels, c)).map((c) => `owns has unknown channel ${String(c)} (${LOOK_AT_PIN.channels.join(', ')})`);
}
