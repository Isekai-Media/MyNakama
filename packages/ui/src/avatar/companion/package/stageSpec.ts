/**
 * A companion's stage data (`behaviour.stage` in its creature card): its on-screen size, set once (the STAGE contract's
 * `companionHeightPx`, the overlay-is-the-world ruling), and how it comes back when it leaves the stage.
 */
import { STAGE_PIN, type ReturnVia } from '../../contracts/stage.ts';

export interface StageBehaviour {
  /** Standing height in stage pixels on the stage plane, set once: a bigger stage gives more room, never a bigger companion. */
  heightPx: number;
  /** Seconds off stage before the return starts, drawn from [min, max] (a resize returns at once). */
  offstageSeconds: [number, number];
  /** How it comes back, by how it left (along the ground, through the air, or stranded by a resize): drawn from each list. */
  returns: { ground: ReturnVia[]; air: ReturnVia[]; resize: ReturnVia[] };
  basis?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const VIA: readonly string[] = STAGE_PIN.returnVia;

/** Schema check of `behaviour.stage`. Returns every error. */
export function validateStageBehaviour(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.stage must be an object'];
  const errors: string[] = [];
  const h = raw.heightPx;
  if (typeof h !== 'number' || !Number.isInteger(h) || h < STAGE_PIN.companionHeightPx.min) errors.push(`behaviour.stage.heightPx must be whole stage pixels >= ${STAGE_PIN.companionHeightPx.min}`);
  const s = raw.offstageSeconds;
  if (!Array.isArray(s) || s.length !== 2 || !s.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0) || s[0] > s[1]) {
    errors.push('behaviour.stage.offstageSeconds must be [min, max] seconds with 0 <= min <= max');
  }
  if (!isObj(raw.returns)) errors.push('behaviour.stage.returns must map ground, air and resize to return lists');
  else for (const k of ['ground', 'air', 'resize'] as const) {
    const list = raw.returns[k];
    if (!Array.isArray(list) || !list.length || !list.every((v) => typeof v === 'string' && VIA.includes(v))) {
      errors.push(`behaviour.stage.returns.${k} must list one or more of ${VIA.join(', ')}`);
    }
  }
  return errors;
}
