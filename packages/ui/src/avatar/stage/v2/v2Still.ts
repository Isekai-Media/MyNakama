/**
 * What "still" means for a v2 companion (the idle canvas, C8; promise 4: "when idle, the frame governor draws only
 * as often as the motion needs"). A v2 body always breathes and its tail and ears never stop, so it is never motionless;
 * the question is whether a lower frame rate would show. Two rules, the second on top of the first:
 *
 * 1. **The invisible rule, always on (a stream included).** The v1 governor's own: at the rate it is drawn, nothing on
 *    it may move more than one step (`stepPx`, a pixel) on screen between two frames. The fastest joint decides: slow
 *    enough for the resting rate (a sit, a lie, a sleep: a breath and a slow tail) it rests at that; slow enough for the
 *    measured ceiling it is drawn at that; faster, full rate. Nobody can see this rule work.
 * 2. **The idle rate, only where one is set (the desk).** A body that stays where it is, is drawn no faster than the idle
 *    rate while it holds a posture (stand, sit, lie, sleep), and no faster than the measured ceiling while it plays a
 *    one-shot in place (a fidget). This one shows: a standing fox's tail tip moves 50 to 160 pixels a second, so at 15
 *    frames a second it steps 3 to 10 pixels a frame, the look of animation drawn on fours. It reads as alive, not as
 *    smooth; which is why a stream, sent at 60, leaves it off.
 *
 * Full rate, under either rule, whatever the joints measure: it travels (a gait, any ground speed, the air, leaving or
 * coming back), an alert's reaction plays, it speaks (the jaw is no joint the measure sees), it thinks, the showcase runs.
 *
 * Up is at once (the update it starts to move in is drawn at the new rate); down waits `SETTLE_S` of calm, so a tail
 * that crosses a line does not flip the cadence on every swing. Asleep is no case of its own: its breath is the slowest
 * motion the body has, and rule 1 rests it. Pure; the stage (stageHost.ts) feeds it and hands the governor its mode.
 */

/** The governor's modes a v2 body is in (frameGovernor.ts `modes`): `rest` and `fidget` are measured, the third is unknown to it, so full rate. */
type V2PaceMode = 'rest' | 'fidget' | 'v2-move';
/** How long the motion must stay under a line before the rate comes down to it, seconds. */
export const SETTLE_S = 0.5;

export interface V2Reading {
  /** It changes place: a gait plays, it has ground speed, it is in the air, or it is leaving or coming back on purpose. */
  travelling: boolean;
  /** A one-shot is under way (a fidget, a told move, a transition between postures). */
  oneShot: boolean;
  /** An alert's reaction plays. */
  reacting: boolean;
  /** Its voice sounds, or the mouth is still closing. */
  speaking: boolean;
  thinking: boolean;
  showing: boolean;
  /** The fastest joint on screen, stage pixels per second (v2Cover.ts). */
  motionPxPerSecond: number;
}

export interface V2PaceRates {
  /** The most anything may move between two frames, stage pixels. */
  stepPx: number;
  /** The rate a body at rest is drawn at under rule 1, frames per second (the governor's own). */
  restFps: number;
  /** The ceiling of a measured behaviour, frames per second. */
  measuredMaxFps: number;
  /** Rule 2's idle rate, frames per second; null: rule 1 alone. */
  idleFps: number | null;
}

export interface V2PaceNow {
  mode: V2PaceMode;
  /** The rate `rest` is drawn at now, frames per second. */
  restFps: number;
}

const RANK: Record<V2PaceMode, number> = { rest: 0, fidget: 1, 'v2-move': 2 };
const lower = (a: V2PaceMode, b: V2PaceMode): V2PaceMode => (RANK[a] <= RANK[b] ? a : b);

/** Is it doing something that is drawn at full rate whatever its joints measure? */
function v2Busy(r: V2Reading): boolean {
  return r.travelling || r.reacting || r.speaking || r.thinking || r.showing;
}

/** Rule 1 alone: what the motion needs. */
export function v2Strict(r: V2Reading, k: V2PaceRates): V2PaceMode {
  if (v2Busy(r)) return 'v2-move';
  if (r.motionPxPerSecond <= k.stepPx * k.restFps) return 'rest';
  return r.motionPxPerSecond <= k.stepPx * k.measuredMaxFps ? 'fidget' : 'v2-move';
}

/** The mode this reading asks for, with no memory, and the rate a rest is drawn at. */
export function v2Wants(r: V2Reading, k: V2PaceRates): V2PaceNow {
  const strict = v2Strict(r, k);
  if (k.idleFps === null || strict === 'rest') return { mode: strict, restFps: k.idleFps === null ? k.restFps : Math.min(k.idleFps, k.restFps) };
  if (v2Busy(r)) return { mode: 'v2-move', restFps: k.idleFps };
  return { mode: r.oneShot ? lower(strict, 'fidget') : 'rest', restFps: k.idleFps };
}

/** Is `a` a dearer pace than `b` (a higher mode, or the same rest drawn faster)? */
const above = (a: V2PaceNow, b: V2PaceNow): boolean => RANK[a.mode] > RANK[b.mode] || (a.mode === b.mode && a.mode === 'rest' && a.restFps > b.restFps);
const same = (a: V2PaceNow, b: V2PaceNow): boolean => a.mode === b.mode && (a.mode !== 'rest' || a.restFps === b.restFps);

export class V2Pace {
  private now: V2PaceNow = { mode: 'v2-move', restFps: 0 };
  private calm = 0;
  /** The dearest pace asked for during the calm being waited out (it comes down to that, not past it). */
  private floor: V2PaceNow | null = null;

  get mode(): V2PaceMode { return this.now.mode; }
  /** Is it still: drawn at the resting or the idle rate? */
  get still(): boolean { return this.now.mode === 'rest'; }

  /** Once per update. */
  step(dt: number, r: V2Reading, k: V2PaceRates): V2PaceNow {
    const want = v2Wants(r, k);
    if (above(want, this.now) || same(want, this.now)) { this.now = want; this.calm = 0; this.floor = null; return this.now; }
    if (!this.floor || above(want, this.floor)) this.floor = want;
    if ((this.calm += Math.max(0, dt)) >= SETTLE_S) { this.now = this.floor; this.calm = 0; this.floor = null; }
    return this.now;
  }

  /** A new companion, or a new layout: full rate until it has settled again. */
  reset(): void { this.now = { mode: 'v2-move', restFps: 0 }; this.calm = 0; this.floor = null; }
}
