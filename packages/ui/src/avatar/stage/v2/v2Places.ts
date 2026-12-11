/**
 * Where a v2 body can be told to go, and what its walls are, pure: no three.js, no
 * stage. The walls are the borders of the picture the companion is drawn in: it is never drawn past them, so they are
 * the true walls wherever the picture is shown (the stream in OBS, a window, the screen). The stage frame's walk range
 * is that picture's floor with the body's own width already taken off, so "at the wall" is the end of that range.
 *
 * Five places across (left_edge, left, centre, right, right_edge: the same names a v1 body's thirds use, plus the two
 * walls). Depth is not here: it is the engine's scale (`companion/v2/depth.ts`), asked through `V2Commands.goDepth`.
 * Every answer is a name, never a coordinate.
 */
import type { SceneThing } from '@nakama/contracts/body';
import type { RoamBounds } from '../../companion/behaviour.ts';
import type { PresenterKind } from '../../contracts/stage.ts';
import type { CanvasPx, FacecamRect } from '../space/facecamRect.ts';
import { THIRDS, thirdCentre, thirdOf } from '../moves/moveWhere.ts';

export const LEFT_EDGE = 'left_edge';
export const RIGHT_EDGE = 'right_edge';
/** The places across the floor, left to right. */
export const X_PLACES = [LEFT_EDGE, ...THIRDS, RIGHT_EDGE] as const;
export type XPlace = (typeof X_PLACES)[number];
/** Within this share of the floor's width of a wall, the body is at that wall. */
const EDGE_REACH_SHARE = 0.05;
/**
 * A body told to a wall stands this share of its body length from it. The
 * walk range keeps a whole length off each wall for every move of its life; standing still at the wall the dragon's
 * bones reach 0.39 to 0.44 m of its 1.09 m from the anchor (measured at 2560x1440), so a whole length left its edge
 * stop 289 px off the border, twice its own half width. The edge places stop at this share instead (0.55 m on the
 * dragon, past its bones with room), and the screen word judges "in view" on the same reach (v2Presence.ts).
 */
export const WALL_REACH_SHARE = 0.5;
export const LEFT_WALL = 'left_wall';
export const RIGHT_WALL = 'right_wall';

const usable = (r: readonly [number, number] | null | undefined): r is readonly [number, number] => !!r && r[1] > r[0];

/** The place x is at: a wall when within reach of it, else the third it is over. */
export function xZone(x: number, range: readonly [number, number] | null | undefined): XPlace {
  if (!usable(range)) return 'centre';
  const reach = (range[1] - range[0]) * EDGE_REACH_SHARE;
  if (x <= range[0] + reach) return LEFT_EDGE;
  if (x >= range[1] - reach) return RIGHT_EDGE;
  return thirdOf(x, range);
}

/** Where a named place is: the wall itself, or the middle of its third. */
export function xTarget(name: XPlace, range: readonly [number, number]): number {
  if (name === LEFT_EDGE) return range[0];
  if (name === RIGHT_EDGE) return range[1];
  return thirdCentre(THIRDS.indexOf(name), range);
}

/** What the picture is, by who shows it: the words a wall is described with. */
const PICTURE: Readonly<Record<PresenterKind, string>> = {
  obs: 'the stream picture (the overlay in OBS)',
  desktop: 'the screen',
};

/** The two walls, for the scene list: things the brain can name in an answer, never places to ask for. */
export function wallThings(presenter: PresenterKind): SceneThing[] {
  const picture = PICTURE[presenter] ?? 'the picture';
  return [
    { name: LEFT_WALL, kind: 'wall', lands: false, is: `the left border of ${picture}: ${LEFT_EDGE} is right against it` },
    { name: RIGHT_WALL, kind: 'wall', lands: false, is: `the right border of ${picture}: ${RIGHT_EDGE} is right against it` },
  ];
}

/**
 * The streamer's camera as a thing of the scene, with where it sits in the picture (which third across, and top,
 * middle or bottom), from the face-cam rectangle of the streamer setup. Null when no rectangle was set.
 */
export function facecamThing(rect: FacecamRect | null | undefined, canvas: CanvasPx | null | undefined): SceneThing | null {
  if (!rect || !canvas || !(canvas.w > 0) || !(canvas.h > 0) || !(rect.w > 0) || !(rect.h > 0)) return null;
  const across = thirdOf(rect.x + rect.w / 2, [0, canvas.w]);
  const cy = (rect.y + rect.h / 2) / canvas.h, down = cy < 1 / 3 ? 'top' : cy < 2 / 3 ? 'middle' : 'bottom';
  return { name: 'facecam', kind: 'object', lands: false, is: `the streamer's camera picture, over the ${across} third of the picture, at the ${down}` };
}

/**
 * The floor with its walls moved in to the part of the picture the OBS scene shows (`shown`: two fractions of the
 * picture's width). The frame keeps the body's own half width off each wall of the picture; the same margin is kept
 * off each edge of the shown part. A part too narrow for that leaves one point: the middle of what is shown.
 */
export function shownWalk(walk: RoamBounds, visibleWidth: number, shown: readonly [number, number]): RoamBounds {
  const centre = (walk.x[0] + walk.x[1]) / 2, left = centre - visibleWidth / 2;
  const margin = Math.max(0, (visibleWidth - (walk.x[1] - walk.x[0])) / 2);
  let x0 = Math.max(walk.x[0], left + shown[0] * visibleWidth + margin), x1 = Math.min(walk.x[1], left + shown[1] * visibleWidth - margin);
  if (x1 < x0) x0 = x1 = Math.min(walk.x[1], Math.max(walk.x[0], left + ((shown[0] + shown[1]) / 2) * visibleWidth));
  return { ...walk, x: [x0, x1] };
}
