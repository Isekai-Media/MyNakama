/**
 * The VARIATION contract (docs/engine/contracts/VARIATION.md): the knobs the engine varies per clip (speed,
 * amplitude, mirror, phase) and the tolerances file animation publishes per companion
 * (`library/props/<id>/tolerances.json`). A clip with no row, or a refusing row, is never varied.
 */
import { isObj, named, oneOf, rangeWithin } from './check.ts';

export const VARIATION_PIN = {
  contract: 'variation',
  version: 1,
  file: 'library/props/<id>/tolerances.json',
  knobs: ['speed', 'amplitude', 'mirror', 'phase'],
  kinds: ['loop', 'oneshot', 'edge', 'turn', 'locomotion', 'additive'],
  speedLimits: [0.5, 2],
  amplitudeLimits: [0, 1.5],
  amplitudeRefusedFor: ['edge', 'turn', 'locomotion'],
  mirrorRefusedFor: ['turn'],
  phaseAllowedFor: ['loop', 'locomotion'],
  easeSeconds: 0.5,
} as const;

export type ClipKind = (typeof VARIATION_PIN.kinds)[number];

interface ToleranceRow {
  kind: ClipKind;
  /** false = played exactly as authored; the row then carries no knobs. */
  vary?: boolean;
  speed?: [number, number];
  amplitude?: [number, number];
  mirror?: boolean;
  phase?: boolean;
}

export interface Tolerances {
  version: 1;
  companion: string;
  clips: Record<string, ToleranceRow>;
}

/** What the engine may draw for one clip, every knob resolved. */
export interface ClipVariation {
  speed: [number, number];
  amplitude: [number, number];
  mirror: boolean;
  phase: boolean;
}

/** The refusal: every knob at its authored value. */
export const NO_VARIATION: Readonly<ClipVariation> = Object.freeze({ speed: [1, 1] as [number, number], amplitude: [1, 1] as [number, number], mirror: false, phase: false });

const ROW_KEYS = new Set<string>(['kind', 'vary', ...VARIATION_PIN.knobs]);
const has = (list: readonly string[], v: string): boolean => list.includes(v);

function validateRow(raw: unknown, at: string): string[] {
  if (!isObj(raw)) return [`${at} must be an object`];
  const errors: string[] = [];
  const kind = oneOf(VARIATION_PIN.kinds, raw.kind) ? raw.kind : undefined;
  if (!kind) errors.push(`${at}.kind must be one of ${VARIATION_PIN.kinds.join(', ')}`);
  for (const k of Object.keys(raw)) if (!ROW_KEYS.has(k)) errors.push(`${at}.${k} is not a knob (${VARIATION_PIN.knobs.join(', ')})`);
  if (raw.vary !== undefined && typeof raw.vary !== 'boolean') errors.push(`${at}.vary must be true or false`);
  if (raw.vary === false) {
    const knobs = VARIATION_PIN.knobs.filter((k) => raw[k] !== undefined);
    if (knobs.length) errors.push(`${at} refuses variation (vary: false) but carries ${knobs.join(', ')}`);
    return errors;
  }
  const [sLo, sHi] = VARIATION_PIN.speedLimits, [aLo, aHi] = VARIATION_PIN.amplitudeLimits;
  if (raw.speed !== undefined && !rangeWithin(raw.speed, sLo, sHi, 1)) errors.push(`${at}.speed must be [min, max] holding 1, within [${sLo}, ${sHi}]`);
  if (raw.amplitude !== undefined) {
    if (kind && has(VARIATION_PIN.amplitudeRefusedFor, kind)) errors.push(`${at}: a ${kind} clip refuses amplitude`);
    else if (!rangeWithin(raw.amplitude, aLo, aHi, 1)) errors.push(`${at}.amplitude must be [min, max] holding 1, within [${aLo}, ${aHi}]`);
  }
  if (raw.mirror !== undefined) {
    if (typeof raw.mirror !== 'boolean') errors.push(`${at}.mirror must be true or false`);
    else if (raw.mirror && kind && has(VARIATION_PIN.mirrorRefusedFor, kind)) errors.push(`${at}: a ${kind} clip refuses mirror (its mirror is its own clip)`);
  }
  if (raw.phase !== undefined) {
    if (typeof raw.phase !== 'boolean') errors.push(`${at}.phase must be true or false`);
    else if (raw.phase && kind && !has(VARIATION_PIN.phaseAllowedFor, kind)) errors.push(`${at}: phase is only for ${VARIATION_PIN.phaseAllowedFor.join(' and ')} clips`);
  }
  return errors;
}

/** Schema and rule check of a tolerances file. Returns every error. */
export function validateTolerances(raw: unknown): string[] {
  if (!isObj(raw)) return ['tolerances must be an object'];
  const errors: string[] = [];
  if (raw.version !== 1) errors.push('tolerances.version must be 1');
  if (!named(raw.companion)) errors.push('tolerances.companion must name the companion');
  if (!isObj(raw.clips)) errors.push('tolerances.clips must map clip names to rows');
  else for (const [clip, row] of Object.entries(raw.clips)) errors.push(...validateRow(row, `tolerances.clips.${clip}`));
  return errors;
}

/** What the engine may vary for a clip. No file, no row, or a refusing row: nothing. A knob left out: its authored value. */
export function resolveTolerance(t: Tolerances | undefined, clip: string): ClipVariation {
  const row = t?.clips[clip];
  if (!row || row.vary === false) return { speed: [1, 1], amplitude: [1, 1], mirror: false, phase: false };
  return {
    speed: row.speed ? [row.speed[0], row.speed[1]] : [1, 1],
    amplitude: row.amplitude ? [row.amplitude[0], row.amplitude[1]] : [1, 1],
    mirror: row.mirror ?? false,
    phase: row.phase ?? false,
  };
}
