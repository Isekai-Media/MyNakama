/**
 * THE DISTANCE AXIS (default: the companion as it loads; close: it walks up to the camera, as if to whisper a secret;
 * far: further away and smaller): three named stops on the ONE depth ladder (companion/v2/depth.ts), never a second scale.
 * - Default: scale 1, today's plane.
 * - Far: the ladder's far end (`DEPTH.far`).
 * - Close-up: the biggest scale of the ladder (a whole step, or the floor band's own limit) at which the body, standing at the front of the floor nearest the
 *   camera's eye (x toward 0), is wholly in view (its sides and top inside the picture, its nearest foot on the canvas,
 *   not cropped as `to_me`'s near end is: v2Depth.ts `isCloseUp`) and clear of every marked solid (the face cam, the
 *   box). It walks there while it grows.
 *
 * Pure: the frame, the walk region, the body's measurements and the marked solids in; a stop out.
 */
import type { ManifestScale } from '@nakama/contracts/companion';
import type { DistanceLevel } from '@nakama/contracts/skillBook';
import { DEPTH, depthOfStep, depthRadius, roamAtDepth, wallsNear } from '../../companion/v2/depth.ts';
import { roamX, type RoamBounds } from '../../companion/behaviour.ts';
import { project, whereIs, type StageFrame } from '../space/frame.ts';
import { v2Metrics } from './v2Frame.ts';
import { DEPTH_STAGE_TOLERANCE, floorHoldsScale } from './v2Depth.ts';
import { MarkedFloor } from './v2Marks.ts';
import type { MarkedThing } from './obsMarks.ts';

/** Two scales nearer than this are the same stop (the stage's DEPTH_SAME). The level's words are moveLane.ts's DISTANCE_WORDS. */
const DISTANCE_SAME = 1e-3;

interface CloseUpStop { k: number; x: number; z: number }
interface CloseUpAsk {
  frame: StageFrame;
  /** The walk region at the default size (the frame's, or the part of it the OBS scene shows). */
  walk: RoamBounds;
  scale: ManifestScale;
  /** The marked OBS sources (solids and perches): the stop keeps the drawn body clear of each. */
  things?: readonly MarkedThing[];
  /** The stretch of floor (default size) that holds x: its walls set how big the body may grow there. */
  stretchAt?(x: number): RoamBounds | null;
}

/** The Close-up stop on this stage, or null when no step nearer than the default keeps the body in view and clear. */
export function closeUpStop(a: CloseUpAsk): CloseUpStop | null {
  const radius = depthRadius(a.scale), m = v2Metrics(a.scale), H = a.frame.sizePx.heightPx;
  // The ladder's whole steps nearer than the default, and the scale at which the floor band just holds its feet (the
  // biggest it is drawn uncropped, v2Depth.ts): the biggest of them that passes is the stop.
  const limit = floorHoldsScale(a.walk.z, radius);
  const ks = [...(limit > 1 + DISTANCE_SAME && limit < DEPTH.near ? [limit] : []), ...Array.from({ length: DEPTH.steps }, (_, i) => depthOfStep(DEPTH.steps - i))].sort((p, q) => q - p);
  for (const k of ks) {
    const region = roamAtDepth(a.walk, k, radius), z = region.z[1], [lo, hi] = roamX(region, z);
    if (!(lo <= hi)) continue; // the walls leave no floor this big
    let x = Math.min(hi, Math.max(lo, 0)); // the camera's eye is over the middle of the picture
    if (a.things?.length) {
      const body = { r: radius * k, rAir: radius * k, h: a.scale.height * k, flies: false };
      const spot = new MarkedFloor(a.frame, region, a.things, body).clearSpot(x, z, 0);
      if (!spot || spot.y > 0) continue;
      x = spot.x;
    }
    const walls = wallsNear(a.stretchAt?.(x) ?? a.walk, radius);
    if (walls !== null && k > walls + DISTANCE_SAME) continue; // the depth layer would stop it short of this step
    if (whereIs(a.frame, { x, z, r: m.groundRadius * k, yMin: 0, yMax: m.standingHeight * k }).where !== 'inside') continue;
    if (project(a.frame, { x, y: 0, z: z + k * radius }).y > H + DEPTH_STAGE_TOLERANCE.footPx) continue; // its feet cropped
    return { k, x, z };
  }
  return null;
}

/**
 * The level a drawn scale is at: arrived on a stop, that stop's name; between two stops (or still easing), null.
 * `closeUp`: the Close-up stop's scale this stage last chose (null: none chosen yet).
 */
export function distanceLevel(d: { now: number; target: number }, closeUp: number | null): DistanceLevel | null {
  if (Math.abs(d.now - d.target) >= DISTANCE_SAME) return null;
  if (Math.abs(d.now - 1) < DISTANCE_SAME) return 'default';
  if (Math.abs(d.now - DEPTH.far) < DISTANCE_SAME) return 'far';
  if (closeUp !== null && Math.abs(d.now - closeUp) < DISTANCE_SAME) return 'close_up';
  return null;
}
