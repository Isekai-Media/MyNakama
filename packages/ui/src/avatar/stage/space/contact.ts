/**
 * Standing on a screen line by the paws (surface card; the world's desktop note): on a flat stage (the desktop, an
 * OBS source without ground geometry) a surface is a line on screen: the ground line, the taskbar, a window's top. The
 * companion meets it by its contact points' lowest projection, not its origin: nearer paws project lower, so it rises
 * just enough for the lowest one to sit on the line. Pure; lengths in model units around the anchor.
 */
import type { StageFrame } from './frame.ts';

const rad = (deg: number) => (deg * Math.PI) / 180;

/** A contact point now, around the anchor (model units). */
export type Point = { x: number; y: number; z: number };

/** The height on the stage plane (z = 0) that projects onto a screen row (stage pixels from the top). */
export function lineY(f: StageFrame, linePx: number): number {
  const H = f.sizePx.heightPx, t = Math.tan(rad(f.fovDeg) / 2);
  return f.cameraY + ((H / 2 - linePx) / (H / 2)) * f.distance * t;
}

/**
 * The lift (units, added to every contact's height) that puts the lowest-projecting contact exactly on a screen row,
 * every other contact at or above it. Contacts are where they are now: placement and heading applied.
 */
export function liftToLine(f: StageFrame, contacts: ReadonlyArray<Point>, linePx: number): number {
  const H = f.sizePx.heightPx, t = Math.tan(rad(f.fovDeg) / 2);
  let lift = -Infinity;
  for (const pp of contacts) {
    // The height this contact needs to project onto the row; the companion takes the highest such need.
    const need = f.cameraY + ((H / 2 - linePx) / (H / 2)) * (f.distance - pp.z) * t - pp.y;
    if (need > lift) lift = need;
  }
  return Number.isFinite(lift) ? lift : lineY(f, linePx);
}
