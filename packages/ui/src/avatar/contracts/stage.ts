/**
 * The STAGE contract (docs/engine/contracts/STAGE.md): one engine, three presenters, the user-set stage size that
 * contains the bounds, the companion's size set once, and out-of-bounds as a named state with a scripted return.
 * Types and checks only; the presenters themselves live in stage/presenters/.
 */
import { isObj, oneOf } from './check.ts';

export const STAGE_PIN = {
  contract: 'stage',
  version: 1,
  presenters: ['desktop', 'obs'],
  presets: { '720p': [1280, 720], '1080p': [1920, 1080], '1440p': [2560, 1440], '2160p': [3840, 2160] },
  minSizePx: [320, 180],
  maxSizePx: [7680, 4320],
  companionHeightPx: { min: 24, maxFractionOfHeight: 0.5, provisionalDefault: 120 },
  edges: ['left', 'right', 'top'],
  edgePolicies: ['open', 'closed'],
  offstageStates: ['onstage', 'leaving', 'offstage', 'returning'],
  offstageMoves: [['onstage', 'leaving'], ['leaving', 'offstage'], ['leaving', 'onstage'], ['offstage', 'returning'], ['returning', 'onstage'], ['onstage', 'offstage']],
  returnVia: ['walk-in', 'fly-in', 'peek-in'],
  defaultFovDeg: 28,
  defaultOffstageSeconds: [2, 6],
} as const satisfies {
  presenters: readonly string[];
  presets: Record<string, readonly [number, number]>;
  offstageMoves: ReadonlyArray<readonly [string, string]>;
  [k: string]: unknown;
};

export type PresenterKind = (typeof STAGE_PIN.presenters)[number];
type StagePreset = keyof typeof STAGE_PIN.presets;
export type StageEdge = (typeof STAGE_PIN.edges)[number];
export type EdgePolicy = (typeof STAGE_PIN.edgePolicies)[number];
export type OffstageState = (typeof STAGE_PIN.offstageStates)[number];
export type ReturnVia = (typeof STAGE_PIN.returnVia)[number];

export interface StageSizePx { widthPx: number; heightPx: number }

/** What a presenter declares: the user's stage size, the companion's size (set once) and what the presenter takes away. */
export interface StageConfig {
  presenter: PresenterKind;
  size: StagePreset | StageSizePx;
  /** The companion's standing height in stage pixels on the stage plane. Never follows the bounds. */
  companionHeightPx: number;
  /** Stage pixels from the bottom edge up to the ground line (the taskbar, a ground strip). */
  groundLinePx: number;
  /** Stage pixels from the top edge down that the companion may not enter. */
  ceilingPx: number;
  /** Which edges the companion may leave through. A closed edge is clamped, never crossed. */
  edges: Record<StageEdge, EdgePolicy>;
}

/** The scripted way back after the companion leaves (the OBS gag: it returns with the ball in its mouth). */
export interface ReturnScript {
  edge: StageEdge;
  via: ReturnVia;
  /** Seconds off stage before the return starts, drawn from [min, max] (0 for a resize). */
  offstageSeconds: [number, number];
  /** A prop id it carries back in. */
  carry?: string;
}

export function resolveStageSize(size: StagePreset | StageSizePx): StageSizePx {
  if (typeof size === 'string') {
    const [widthPx, heightPx] = STAGE_PIN.presets[size];
    return { widthPx, heightPx };
  }
  return { widthPx: size.widthPx, heightPx: size.heightPx };
}

const wholePx = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function sizeOf(raw: unknown): StageSizePx | undefined {
  if (oneOf(Object.keys(STAGE_PIN.presets) as StagePreset[], raw)) return resolveStageSize(raw);
  if (!isObj(raw) || !wholePx(raw.widthPx) || !wholePx(raw.heightPx)) return undefined;
  const [minW, minH] = STAGE_PIN.minSizePx, [maxW, maxH] = STAGE_PIN.maxSizePx;
  if (raw.widthPx < minW || raw.heightPx < minH || raw.widthPx > maxW || raw.heightPx > maxH) return undefined;
  return { widthPx: raw.widthPx, heightPx: raw.heightPx };
}

/** Schema check of a presenter's stage declaration. Returns every error. */
export function validateStage(raw: unknown): string[] {
  if (!isObj(raw)) return ['stage must be an object'];
  const errors: string[] = [];
  if (!oneOf(STAGE_PIN.presenters, raw.presenter)) errors.push(`stage.presenter must be one of ${STAGE_PIN.presenters.join(', ')}`);
  const size = sizeOf(raw.size);
  if (!size) errors.push(`stage.size must be a preset (${Object.keys(STAGE_PIN.presets).join(', ')}) or whole { widthPx, heightPx } from ${STAGE_PIN.minSizePx.join('x')} to ${STAGE_PIN.maxSizePx.join('x')}`);
  const { min, maxFractionOfHeight } = STAGE_PIN.companionHeightPx;
  const h = raw.companionHeightPx;
  if (!wholePx(h) || h < min || (size && h > size.heightPx * maxFractionOfHeight)) {
    errors.push(`stage.companionHeightPx must be whole pixels from ${min} to ${maxFractionOfHeight} of the stage height`);
  }
  if (!wholePx(raw.groundLinePx) || raw.groundLinePx < 0) errors.push('stage.groundLinePx must be whole pixels >= 0');
  if (!wholePx(raw.ceilingPx) || raw.ceilingPx < 0) errors.push('stage.ceilingPx must be whole pixels >= 0');
  if (size && wholePx(h) && wholePx(raw.groundLinePx) && wholePx(raw.ceilingPx) && size.heightPx - raw.groundLinePx - raw.ceilingPx < h) {
    errors.push('stage leaves no room: the companion must fit between the ground line and the ceiling');
  }
  if (!isObj(raw.edges)) errors.push('stage.edges must name a policy for left, right and top');
  else for (const edge of STAGE_PIN.edges) {
    if (!oneOf(STAGE_PIN.edgePolicies, raw.edges[edge])) errors.push(`stage.edges.${edge} must be open or closed`);
  }
  return errors;
}

const MOVES = new Set<string>(STAGE_PIN.offstageMoves.map(([a, b]) => `${a}>${b}`));

/** The out-of-bounds moves the contract allows: off stage is always followed by a scripted return, never a jump back. */
export function canMoveOffstage(from: OffstageState, to: OffstageState): boolean {
  return MOVES.has(`${from}>${to}`);
}
