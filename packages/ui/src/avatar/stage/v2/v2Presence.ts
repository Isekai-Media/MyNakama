/**
 * Where a v2 companion is on its stage (the streamer's
 * design of 2026-11-14): the engine knows whether it is in the scene. Each frame its swept body (v2Frame.ts's metrics) is
 * judged against the stage frame by the same `whereIs` the v1 stage uses: inside, crossing an edge, or wholly outside.
 *
 * Leaving on purpose is a state, never a bug: `leave` walks it out past a side of the canvas through the seam's own goTo
 * (which holds the life, so the leash never runs while it is away), and it stays out until `comeBack`, which walks it
 * home and gives the life back (`hold(false)`, the leash with it).
 *
 * Hidden in place is the other way out of sight (fix round 2): while no spot clear
 * of every marked solid is left for the body where it is, it is not drawn (`hide`, by the solid's name) until the stage
 * brings it back at a clear spot (`show`). It is not away: it has not left, it is only not drawn.
 */
import type { StageEdge } from '../../contracts/stage.ts';
import type { DistanceLevel } from '@nakama/contracts/skillBook';
import type { CompanionEngine } from '../../companion/v2/engine.ts';
import type { StageFrame } from '../space/frame.ts';
import { screenRegion, type ScreenRegion } from '../space/screenRegion.ts';
import { v2Metrics } from './v2Frame.ts';
import { WALL_REACH_SHARE } from './v2Places.ts';
import { drawnScale } from './v2Depth.ts';

type FrameWhere = 'inside' | 'crossing' | 'outside';
/** Away on purpose: walking out, out (until called back), walking back in. Null: it lives on the stage. */
export type Away = 'leaving' | 'out' | 'returning' | null;
/**
 * The engine line's part (R1's `stage`): where the body is, by which edge, whether it is away on purpose, and its region
 * of the screen (screenRegion.ts: the one region function the brain's state line reads too).
 */
export interface StagePresence {
  where: FrameWhere; edge: StageEdge | null; away: Away; region: ScreenRegion;
  /** The distance axis' level it is at (distance.ts), beside its region: null between two stops; the stage adds it (StageHost.engineState). */
  distance?: DistanceLevel | null;
}
export type LeaveAnswer = { ok: true; edge: 'left' | 'right' } | { ok: false; reason: 'no-frame' | 'away' | 'no-walk' };

/** How far past the side it walks, in body radii beyond wholly out (so it is out, not on the line). */
const LEAVE_MARGIN_R = 0.5;
/** The least time a body hidden in place stays hidden, seconds (it vanishes and comes back, it never flickers). */
export const HIDE_BEAT_S = 0.25;

const tanHalf = (f: StageFrame) => Math.tan((f.fovDeg * Math.PI) / 360);

export class V2Presence {
  private awayNow: Away = null;
  private lastEdge: 'left' | 'right' | null = null;
  private now: StagePresence | null = null;
  /** Bumped by every leave and come-back: a goal that arrives after another order is not that order's. */
  private order = 0;
  /** Hidden in place: the solid that leaves it no clear spot, by name (null: it is drawn). */
  private hiddenBy: string | null = null;
  /** Seconds it has been hidden (it is shown again no sooner than HIDE_BEAT_S: a vanish, never a flicker). */
  private hiddenFor = 0;

  get hidden(): string | null { return this.hiddenBy; }
  /** Hidden this long, seconds (0 while drawn). */
  get hiddenSeconds(): number { return this.hiddenBy ? this.hiddenFor : 0; }
  /** Not drawn from this frame on, the solid named. */
  hide(by: string): void { if (!this.hiddenBy) this.hiddenFor = 0; this.hiddenBy = by; }
  /** Drawn again (the stage placed it clear first). */
  show(): void { this.hiddenBy = null; this.hiddenFor = 0; }
  /** The hidden beat's clock (once a frame). */
  tick(dt: number): void { if (this.hiddenBy) this.hiddenFor += dt; }

  get state(): StagePresence | null { return this.now; }
  get away(): Away { return this.awayNow; }

  /** Once a frame, after the engine stepped. */
  update(frame: StageFrame | null, e: CompanionEngine): void {
    if (!frame) { this.now = null; return; }
    // The body as it is drawn (depth through scale), at the height it stands at (a top, the air): one region, two readers.
    const m = v2Metrics(e.scale), s = e.state, k = drawnScale(e), y = Math.max(0, e.height ?? 0);
    // Its reach as drawn (v2Places WALL_REACH_SHARE of its length): a whole length
    // read a body told to the wall, drawn 137 px inside the border, as crossing it.
    const region = screenRegion(frame, { x: s.x, z: s.z, r: m.groundRadius * WALL_REACH_SHARE * k, yMin: y, yMax: y + m.standingHeight * k });
    const where: FrameWhere = region.view === 'in_view' ? 'inside' : region.view === 'out_of_view' ? 'outside' : 'crossing';
    this.now = { where, edge: region.edge ?? (this.awayNow ? this.lastEdge : null), away: this.awayNow, region };
  }

  /** Walk out past a side of the canvas (the nearer one unless named) and stay there until called back. */
  leave(frame: StageFrame | null, e: CompanionEngine, edge?: 'left' | 'right'): LeaveAnswer {
    if (!frame) return { ok: false, reason: 'no-frame' };
    if (this.awayNow === 'leaving' || this.awayNow === 'out') return { ok: false, reason: 'away' };
    if (!frame.walk) return { ok: false, reason: 'no-walk' };
    const s = e.state, side = edge ?? (s.x >= 0 ? 'right' : 'left'), sign = side === 'right' ? 1 : -1;
    const r = v2Metrics(e.scale).groundRadius * drawnScale(e), k = tanHalf(frame) * (frame.sizePx.widthPx / frame.sizePx.heightPx);
    const z = Math.min(frame.walk.z[1], Math.max(frame.walk.z[0], s.z));
    // Wholly out past a side at depth z: x - r sqrt(1 + k^2) > (D - z) k (frame.ts's walk rule, mirrored).
    const x = sign * ((frame.distance - z) * k + r * Math.sqrt(1 + k * k) + LEAVE_MARGIN_R * r);
    const order = ++this.order;
    this.awayNow = 'leaving';
    this.lastEdge = side;
    e.goTo({ x, z, then: () => { if (this.order === order) this.awayNow = 'out'; } });
    return { ok: true, edge: side };
  }

  /**
   * Called back: it walks home from where it went out, and its life (and the leash) starts again there. Home is the
   * walk's middle, or `home` when the stage names one (the stretch of floor its side opens on, between marked solids).
   */
  comeBack(frame: StageFrame | null, e: CompanionEngine, home?: { x: number; z: number }): boolean {
    if (!frame || (this.awayNow !== 'leaving' && this.awayNow !== 'out')) return false;
    const walk = frame.walk, z = home?.z ?? (walk ? (walk.z[0] + walk.z[1]) / 2 : 0), x = home?.x ?? (walk ? (walk.x[0] + walk.x[1]) / 2 : 0);
    const order = ++this.order;
    this.awayNow = 'returning';
    e.goTo({ x, z, then: () => { if (this.order !== order) return; this.awayNow = null; e.hold(false); } });
    return true;
  }

  /** The edge it last went out by (null before its first exit). */
  get exitEdge(): 'left' | 'right' | null { return this.lastEdge; }

  /** The companion left the stage: forget everything. */
  reset(): void { this.awayNow = null; this.now = null; this.lastEdge = null; this.order++; this.hiddenBy = null; this.hiddenFor = 0; }
}
