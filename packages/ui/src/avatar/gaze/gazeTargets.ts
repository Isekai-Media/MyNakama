/**
 * What the companion looks at (docs/engine/contracts/LOOK_AT.md § Targets), pure stage maths around the anchor (model
 * units: x right, y up, z toward the camera), by the contract's priority unless a target is forced (the `lookAt`
 * command): a `point` (an event the director names) over being spoken to (`camera` on the streamer profile, `user` on
 * the desktop; with a head tilt) over the `mouse` while it moved in the last 2 s, over `none`.
 */
import { LOOK_AT_PIN } from '../contracts/lookAt.ts';
import type { StageFrame } from '../stage/space/frame.ts';

/** A cursor this near the companion's screen box (stage pixels) wakes the frames to full rate; farther, it does not. */
export const CURSOR_WAKE_RADIUS_PX = 160;

export type Point = { x: number; y: number; z: number };
export type Resolved = { kind: 'none' } | { kind: 'mouse' | 'user' | 'camera' | 'point'; at: Point; roll: boolean };
export type Profile = 'desktop' | 'streamer';

const rad = (deg: number) => (deg * Math.PI) / 180;

/** The stage pixel (px, py) as a point at depth z: the inverse of frame.ts's `project`. */
export function stageToDepth(f: StageFrame, px: number, py: number, z: number): Point {
  const { widthPx: W, heightPx: H } = f.sizePx;
  const t = Math.tan(rad(f.fovDeg) / 2), depth = f.distance - z;
  return { x: ((px - W / 2) / (W / 2)) * depth * t * (W / H), y: f.cameraY + ((H / 2 - py) / (H / 2)) * depth * t, z };
}

export class GazeTargets {
  private mouseAt: { px: number; py: number; at: number } | null = null;
  private named: Point | null = null;
  private spoken = false;
  private forced: Exclude<Resolved['kind'], 'point'> | null = null;
  /** The streamer's webcam, stage pixels (default the top edge's centre; set per streamer). */
  webcamPx: { x: number; y: number } | null = null;

  constructor(public profile: Profile) {}

  /** The cursor at a stage pixel; true when it moved (a polled cursor that stays put is still, and returns false). */
  mouse(px: number, py: number, nowMs: number): boolean {
    if (this.mouseAt && this.mouseAt.px === px && this.mouseAt.py === py) return false;
    this.mouseAt = { px, py, at: nowMs };
    return true;
  }
  point(p: Point | null): void { this.named = p; }
  spokenTo(on: boolean): void { this.spoken = on; }
  /** The `lookAt` command: a target held until cleared (null). */
  force(kind: Exclude<Resolved['kind'], 'point'> | null): void { this.forced = kind; }
  /** A `lookAt` command holds the gaze (even `none`): the idle gaze waits until it is cleared. */
  get forcing(): boolean { return this.forced !== null; }

  /** Is the cursor near enough to the companion's screen box to wake the frames? */
  near(px: number, py: number, box: { minX: number; maxX: number; minY: number; maxY: number }): boolean {
    const dx = Math.max(box.minX - px, 0, px - box.maxX), dy = Math.max(box.minY - py, 0, py - box.maxY);
    return Math.hypot(dx, dy) <= CURSOR_WAKE_RADIUS_PX;
  }

  /** Which target wins now, by the same priority as `resolve`, without placing it (a body with no stage frame reads this). */
  want(): Resolved['kind'] {
    if (this.forced) return this.forced;
    if (this.named) return 'point';
    if (this.spoken) return this.profile === 'streamer' ? 'camera' : 'user';
    return 'mouse';
  }

  /** The target now; `companion` is where it stands (its depth is the cursor's plane). */
  resolve(nowMs: number, f: StageFrame, companion: { x: number; z: number }): Resolved {
    if (this.forced) return this.as(this.forced, nowMs, f, companion, true);
    if (this.named) return { kind: 'point', at: this.named, roll: false };
    if (this.spoken) return this.as(this.profile === 'streamer' ? 'camera' : 'user', nowMs, f, companion, false);
    return this.as('mouse', nowMs, f, companion, false);
  }

  private as(kind: Exclude<Resolved['kind'], 'point'>, nowMs: number, f: StageFrame, c: { x: number; z: number }, forced: boolean): Resolved {
    switch (kind) {
      case 'none': return { kind: 'none' };
      case 'user': return { kind: 'user', at: { x: 0, y: f.cameraY, z: f.distance }, roll: this.spoken };
      case 'camera': {
        const px = this.webcamPx ?? { x: f.sizePx.widthPx / 2, y: 0 };
        const p = stageToDepth(f, px.x, px.y, 0);
        return { kind: 'camera', at: { x: p.x, y: p.y, z: f.distance }, roll: this.spoken };
      }
      case 'mouse': {
        const m = this.mouseAt;
        const recent = m && (forced || nowMs - m.at <= LOOK_AT_PIN.mouseRecentSeconds * 1000);
        return m && recent ? { kind: 'mouse', at: stageToDepth(f, m.px, m.py, c.z), roll: false } : { kind: 'none' };
      }
    }
  }
}
