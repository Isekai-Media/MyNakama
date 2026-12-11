/**
 * Where the body is on the screen, in the screen's own words (whether it is on the screen at all, and whether it is
 * left, center or right, top or bottom): THE ONE region function.
 * The brain's state line (V2Commands.where) and the engine readout (`EngineState.stage.region`) both read its answer,
 * computed once a frame by V2Presence, so the two never disagree.
 *
 * Pure: the stage frame and the body's swept box in, words out. Across is by thirds of the picture's width (left,
 * centre, right: the one spelling of @nakama/contracts/places); up is by halves of its height (top, bottom), judged on the body's projected middle. A body wholly
 * outside the picture is OUT OF VIEW, its own word, past the edge it left by; one crossing an edge is AT THE EDGE.
 */
import type { StageEdge } from '../../contracts/stage.ts';
import { project, whereIs, type StageFrame, type SweptBody } from './frame.ts';

export const ACROSS = ['left', 'centre', 'right'] as const;
export const UP = ['top', 'bottom'] as const;
export type Across = (typeof ACROSS)[number];
export type Up = (typeof UP)[number];
/** In view, crossing an edge of the picture, or wholly out of it. */
export type View = 'in_view' | 'at_the_edge' | 'out_of_view';

export interface ScreenRegion {
  view: View;
  /** The third across its middle is over (beyond a side: that side's third). */
  across: Across;
  /** The half of the picture its middle is in (above the top: top). */
  up: Up;
  /** The edge it crosses or is past; null in view. */
  edge: StageEdge | null;
  /** The region as the brain reads it: `in view, bottom centre`, `out of view, past the right edge`. */
  words: string;
}

/** The region of a swept body (its base at `yMin`, its top at `yMax`, around the anchor) on this frame. */
export function screenRegion(f: StageFrame, b: SweptBody): ScreenRegion {
  const w = whereIs(f, b), { widthPx: W, heightPx: H } = f.sizePx;
  const mid = project(f, { x: b.x, y: (b.yMin + b.yMax) / 2, z: b.z });
  const i = Math.floor((mid.x / W) * 3), across = ACROSS[Math.min(2, Math.max(0, Number.isFinite(i) ? i : 1))]!;
  const up: Up = mid.y < H / 2 ? 'top' : 'bottom';
  const view: View = w.where === 'inside' ? 'in_view' : w.where === 'outside' ? 'out_of_view' : 'at_the_edge';
  const words = view === 'out_of_view' ? `out of view, past the ${w.edge} edge` : view === 'at_the_edge' ? `at the ${w.edge} edge, ${up} ${across}` : `in view, ${up} ${across}`;
  return { view, across, up, edge: w.edge, words };
}
