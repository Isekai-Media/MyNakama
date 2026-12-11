/**
 * A companion's gaits as DATA, beside the turn table: the authoring pipeline's stride-lock numbers as it
 * left them (not retuned). `cast` = the authoring pipeline's cast defaults for the stride lock; `gaits` = stage.json `body.gaits`
 * (`use` names the set: `old` is the companion's own walk, trot and run; `v2` lays its clips over them); `intoWalk` =
 * the v6 turn's carry into the walk (T3); `ground` = stage.json `body.ground`. A companion with no file keeps the clips.
 */
import dragon from './dragon-upgraded.json';
import fox from './fox.json';

interface GaitSet { clips: Partial<Record<'walk' | 'trot' | 'run', string>>; startOnLift?: number; align?: Partial<Record<'trot' | 'run', number>> }

export interface IntoWalk { preDeg: number; preLin: number; carryDeg: number; gestureFade: number; startFit?: { agreeWeighsM2?: number; phase?: number } }

export interface GaitTable {
  cast: {
    contact: { paceTolerance: number }; gaits: Record<string, { rate: number }>; turnRate: number;
    fadeIn: number; startHold: number; fadeOut: number; stopEase: number; stopMinRate: number; stopLead: number;
    gaitFade: number; runMinDist: number; walkBeforeRun: number; steerGain: number; maxCurvature: number; reTurnDeg: number; changeAgree: number;
  };
  gaits: { use: string } & Record<string, GaitSet | string>;
  intoWalk: IntoWalk;
  ground: {
    stop: number; trotMinDist: number; runMinDist: number; turnBias: number; pawNear: number; faceWithinDeg: number; settle: number; slowest: number; giveUp: number;
    /**
     * Nakama's own, not the pipeline's (no-slide round 1): the companion lands ON its spot. A braked stop may take the stop
     * moment up to the foot's settle reach (`footLock.settle.beyondMm`) past its point, held at it; it stands only until its
     * feet are home, then settles the last of the way, half a reach in one paw's step; it takes a goal while the stand is
     * still fading in; and its tour reads a leash run let go on arrival as done (body.ts). Absent: the dragon's arrival.
     */
    land?: boolean;
  };
}

const TABLES: Record<string, GaitTable> = { 'dragon': dragon as unknown as GaitTable, 'fox': fox as unknown as GaitTable };

/** The companion's gait table, or null (it keeps the clip-card travel). */
export function gaitTableFor(id: string): GaitTable | null { return TABLES[id] ?? null; }

/**
 * The clips each gait role plays: the companion's own walk, trot and run (its manifest's locomotion), with the set
 * `use` names laid over them, but only where the package gives that clip a road (its locomotion names it); until then
 * the switch lands on the old clips (ruling, 2026-12-07). `set` is the set in play (null: the old gaits).
 */
export function gaitClips(t: GaitTable, loco: { walk?: { clip: string }; trot?: { clip: string }; run?: { clip: string } }, use: string = t.gaits.use): { clips: Partial<Record<'walk' | 'trot' | 'run', string>>; set: GaitSet | null } {
  const clips: Partial<Record<'walk' | 'trot' | 'run', string>> = {};
  for (const r of ['walk', 'trot', 'run'] as const) { const c = loco[r]?.clip; if (c) clips[r] = c; }
  const s = use === 'old' ? null : t.gaits[use];
  if (!s || typeof s !== 'object') return { clips, set: null };
  const road = Object.entries(s.clips).every(([r, c]) => loco[r as 'walk']?.clip === c); // the package's locomotion names every clip of the set
  return road ? { clips: { ...clips, ...s.clips }, set: s } : { clips, set: null };
}
