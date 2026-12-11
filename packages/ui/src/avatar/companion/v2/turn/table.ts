/**
 * A companion's legs and its stepped turn as DATA (2026-12-06), the same way as the Idle
 * table: one JSON file per companion beside this one, the authoring pipeline's numbers as it left them (not retuned).
 * `legs` and `contacts` are the authoring pipeline's import-contract family; `cast` the authoring pipeline's cast defaults with the companion's own;
 * `turn` the authoring pipeline's stage.json `body.turn` (`use` names the set, `old` is Nakama's turn as it was). A companion with no
 * file keeps the old turn.
 */
import dragon from './dragon-upgraded.json';
import fox from './fox.json';

/** One leg: two joints bent (upper, lower), the end joint keeps its world rotation; `contacts` touch the ground. */
export interface LegData { upper: string; lower: string; end: string; contacts: string[] }

export interface StepData { beyondMm: number; seconds: number; liftMm: number; leadSeconds?: number }

/** The authoring pipeline's foot lock (footlock.js): `cfg` as the authoring pipeline's cast reads it. */
export interface FootLockData {
  on: boolean;
  maxReachMm: number;
  releaseSeconds: number;
  settle: StepData;
  turnStep: StepData;
  swing: { lowBelowMm: number; liftMm: number; holdUntil: number; shoulder: number };
}

/** The stride lock's stepped turn (controller.js, `stepTurn`). */
export interface StepTurnData { clipBelowDeg: number; degPerSecond: number; easeDeg: number; gestureDeg: number; tidySeconds: number }

/** Try 3's lead: the turn runs down the body (body.js `leadApply`). */
interface LeadData {
  hips: string; spine: string[]; neck: string[]; tail: string[];
  headGain: number; headMaxDeg: number; headSeconds: number; chestGain: number; chestMaxDeg: number; chestSeconds: number;
  hipsLagSeconds: number; hipsMaxDeg: number; hipsSeconds: number; tailLagSeconds: number; tailMaxDeg: number; tailSeconds: number;
}

/** Try 4's drop (body.js `dropStep` and the bend wrapper). */
export interface DropData { reach: number; maxMm: number; dropMmS: number; riseMmS: number; aheadSeconds: number; bendTries: number; liftKeepsMm: number; liftAtLeastMm: number }

/** One turn set (stage.json `body.turn.<set>`), without `intoWalk` (the walk's: card C2). */
export interface TurnSet {
  clips: { left: string; right: string };
  intoWalkTidySeconds?: number;
  maxReachMm?: number;
  lead?: LeadData;
  drop?: DropData;
  aimAhead?: [number, number];
  plan?: { stanceHalfSeconds: number };
  homeMm?: number;
  homeSeconds?: number;
  cast?: { stepTurn?: Partial<StepTurnData>; footLock?: Partial<{ turnStep: Partial<StepData> }> };
}

export interface TurnTable {
  contacts: string[];
  legs: LegData[];
  cast: { samples: number; contact: { extractMm: number; meterMm: number }; turnEdge: number; turnInPlaceDeg: number; footLock: FootLockData; stepTurn?: StepTurnData };
  turn: { use: string } & Record<string, TurnSet | string>;
  slideLimit: { mmPerSecond: number; worstMmOnePlant: number };
  look: { at: 'camera' | 'frame'; refaceDeg: number };
  ground: { faceWithinDeg: number; stop: number };
}

const TABLES: Record<string, TurnTable> = { 'dragon': dragon as unknown as TurnTable, 'fox': fox as unknown as TurnTable };

/** The companion's turn table, or null (it keeps the old turn). */
export function turnTableFor(id: string): TurnTable | null { return TABLES[id] ?? null; }

/** The set `use` names (or the one asked), or null for `old` and for a name with no set. */
export function turnSet(t: TurnTable, use: string = t.turn.use): TurnSet | null {
  if (use === 'old') return null;
  const s = t.turn[use];
  return s && typeof s === 'object' ? s : null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The authoring pipeline's `merge` (body.js): b laid over a, object by object. */
export function merge<T>(a: T, b: unknown): T {
  if (!isObj(b)) return a;
  const o: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const k in b) o[k] = isObj(b[k]) && isObj(o[k]) ? merge(o[k], b[k]) : b[k];
  return o as T;
}
