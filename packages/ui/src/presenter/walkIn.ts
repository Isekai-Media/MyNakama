/**
 * The walk-in (design § 11 step 2): on the first open after the first run (the daemon's `arrival` card is owed), the
 * companion comes in from the screen's right edge, by the tray, along the ground, stops, and looks at the cursor. Once:
 * when the card is dismissed the daemon records `arrivedAt` and `arrival` reads null, so a later launch shows the
 * companion at once. No sound: it fires no speech.
 *
 * Only moves the engine already has: `locomote` clamps any point into the walk region, so a far x is the right edge,
 * and it hands the body back to its own life when it gets there (a named place would hold it until told). The canvas
 * stays hidden while the body walks to the edge, and is shown once the body has stood still there; then it walks in.
 * Nothing in the engine says "here" or "arrived", so the body is found with the engine's hit test over the ground: first
 * that it is on the stage at all (the scene command is posted before the body loads; a walk asked before it exists is
 * dropped), then that it has stood still at the edge. Only while the canvas is hidden (a hit test also steers the gaze;
 * the look at the cursor follows).
 */
import type { AvatarCommand } from '../api/avatar.ts';

/** A point far past the right of any walk region: `locomote` clamps it to the region's right edge. */
export const EDGE_X = 1000;
/** How often the hidden body is looked for. */
export const SCAN_MS = 200;
/** Scans in a row the body must stand still for to have reached the edge. */
export const STILL_SCANS = 4;
/** The longest the walk to the edge is waited for, hidden: the walk-in goes on without the edge after this. */
export const EDGE_TIMEOUT_MS = 15_000;
/** The longest the body is waited for (its model loading): with none by then, the canvas is shown and nothing walks. */
export const BODY_TIMEOUT_MS = 15_000;
/** A body that has not moved yet counts as at the edge only this far right (its right side, a fraction of the width). */
const AT_EDGE_RIGHT = 0.85;

/** The span's grain: the body is placed to one of this many columns across the width (a fidget does not move it). */
const COLUMNS = 41;
/**
 * The widest gap between two looks, page pixels. The hit test is the body's own outline (v2Silhouette.ts), not a
 * padded box, so a small or front-on body is narrower than a column and lower than the ground's height: each column's
 * band and the ground are looked at this finely. Far from the body a look costs nothing (the cover's box answers first).
 */
export const LOOK_PX = 12;

/** Where the body is across the ground (the lower half of the window), as fractions of the width; null when none. */
export function bodySpan(hitTest: (x: number, y: number) => boolean, width: number, height: number): { left: number; right: number } | null {
  let left = Infinity, right = -Infinity;
  const band = width / (COLUMNS - 1), looks = Math.max(1, Math.ceil(band / LOOK_PX)), rows = Math.max(2, Math.ceil((0.48 * height) / LOOK_PX) + 1);
  for (let c = 0; c < COLUMNS; c++) {
    const across = c / (COLUMNS - 1);
    column: for (let k = 0; k < looks; k++) {
      const x = Math.min(width - 1, Math.max(0, (c - 0.5 + (k + 0.5) / looks) * band));
      for (let r = 0; r < rows; r++) {
        if (!hitTest(x, (0.5 + (0.48 * r) / (rows - 1)) * height)) continue;
        left = Math.min(left, across);
        right = Math.max(right, across);
        break column;
      }
    }
  }
  return left === Infinity ? null : { left, right };
}

export interface WalkInDeps {
  /** Whether the daemon still owes the Arrive card (`GET /api/onboarding` → `arrival` non-null). */
  owed: () => Promise<boolean>;
  fire: (cmd: AvatarCommand) => Promise<void>;
  /** The engine's hit test, page CSS pixels. */
  hitTest: (x: number, y: number) => boolean;
  size: () => { width: number; height: number };
  /** Show the canvas (it starts hidden). */
  show: () => void;
  sleep: (ms: number) => Promise<void>;
}

type WalkInResult = 'not owed' | 'no body' | 'played' | 'timed out' | 'failed' | 'stopped';

/** Plays the walk-in when it is owed; the canvas is shown in every outcome but `stopped` (the page went). */
export async function walkIn(d: WalkInDeps, stop: { stopped: boolean } = { stopped: false }): Promise<WalkInResult> {
  const owed = await d.owed().catch(() => false);
  if (stop.stopped) return 'stopped';
  if (!owed) {
    d.show();
    return 'not owed';
  }
  const span = () => bodySpan(d.hitTest, d.size().width, d.size().height);
  let found = false;
  for (let i = 0; i < Math.ceil(BODY_TIMEOUT_MS / SCAN_MS) && !found; i++) {
    await d.sleep(SCAN_MS);
    if (stop.stopped) return 'stopped';
    found = span() !== null;
  }
  if (!found) {
    d.show();
    return 'no body';
  }
  try {
    await d.fire({ cmd: 'locomote', to: [EDGE_X, 0], speed: 'walk' });
  } catch {
    if (!stop.stopped) d.show();
    return 'failed';
  }
  let last: { left: number; right: number } | null = null, still = 0, moved = false, atEdge = false;
  for (let i = 0; i < Math.ceil(EDGE_TIMEOUT_MS / SCAN_MS) && !atEdge; i++) {
    await d.sleep(SCAN_MS);
    if (stop.stopped) return 'stopped';
    const now = span();
    const same = !!now && !!last && now.left === last.left && now.right === last.right;
    if (now && last && !same) moved = true;
    still = same ? still + 1 : 0;
    last = now;
    atEdge = still >= STILL_SCANS && (moved || (now?.right ?? 0) >= AT_EDGE_RIGHT);
  }
  d.show();
  try {
    await d.fire({ cmd: 'locomote', to: [0, 0], speed: 'walk' });
    await d.fire({ cmd: 'lookAt', target: 'cursor' });
  } catch {
    return 'failed';
  }
  return atEdge ? 'played' : 'timed out';
}
