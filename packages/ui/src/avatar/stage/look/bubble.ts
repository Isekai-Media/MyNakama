/**
 * The thought bubble's place on a stage, pure: its size in stage pixels from the companion's
 * on-screen height (the species' `anchors.bubble.width`, never below the readable floor), and where it floats: the
 * dots up and to one side of the crown, a thought in words centred over it, a gap above, always inside the frame (it
 * changes sides near an edge and slides along the head rather than clipping), its tail toward the head; hidden off stage.
 * The stage host feeds it the head bone's crown projected each update (stageHost.ts `bubble`).
 */
export { readBubbleAnchor, type BubbleAnchor } from '../../companion/package/anchors.ts';

/** The cloud's drawn proportions (the renderer's canvas: 512 × 352). */
const BUBBLE_ASPECT = 352 / 512;
/** The readable floor, stage pixels: the dots, and a thought in words. */
export const BUBBLE_MIN_DOTS_PX = 110;
export const BUBBLE_MIN_TEXT_PX = 260;
/** The most of the stage's width a bubble may take. */
const MAX_STAGE_SHARE = 0.45;
/** A thought in words is this much wider than the dots (the renderer's text cloud: 0.7 against 0.62 units), times its length's growth. */
const TEXT_OVER_DOTS = 0.7 / 0.62;
/** How far to the side of the crown the dots float, in bubble widths. */
const SIDE_SHIFT = 0.35;
/** Room kept from the frame's edges, stage pixels. */
export const BUBBLE_MARGIN_PX = 8;

/** The text cloud's growth by length (the renderer's sm / md / lg). */
const textGrowth = (len: number): number => (len <= 55 ? 1.3 : len <= 120 ? 1.6 : 1.9);

/**
 * The bubble's size in stage pixels: the dots at `width` of the companion's on-screen height, words grown by length.
 * `roomHPx` (stage pixels above the head, absent: no limit) keeps a grown body's cloud no taller than the room it has, so
 * it still sits on the head (depth through scale); never below the readable floor.
 */
export function bubbleSizePx(heightPx: number, width: number, text: string | null, stageWidthPx = Infinity, roomHPx = Infinity): { w: number; h: number } {
  const floor = text ? BUBBLE_MIN_TEXT_PX : BUBBLE_MIN_DOTS_PX;
  const dots = Math.max(BUBBLE_MIN_DOTS_PX, width * heightPx);
  const raw = text ? Math.max(BUBBLE_MIN_TEXT_PX, dots * TEXT_OVER_DOTS * textGrowth(text.length)) : dots;
  const w = Math.min(raw, Math.max(BUBBLE_MIN_DOTS_PX, MAX_STAGE_SHARE * stageWidthPx), Math.max(floor, roomHPx / BUBBLE_ASPECT));
  return { w, h: w * BUBBLE_ASPECT };
}

interface BubbleIn {
  /** The crown, stage pixels. */
  crown: { x: number; y: number };
  stage: { w: number; h: number };
  size: { w: number; h: number };
  gapPx: number;
  text: boolean;
  onStage: boolean;
}

/** The bubble's centre (stage pixels), its tail across the cloud's width (0 left … 1 right, toward the head), and whether it shows. */
interface BubbleOut { cx: number; cy: number; tail: number; visible: boolean }

export function placeBubble(i: BubbleIn): BubbleOut {
  const { crown, stage, size, gapPx } = i, m = BUBBLE_MARGIN_PX;
  let cx = crown.x;
  if (!i.text) {
    cx = crown.x + SIDE_SHIFT * size.w; // up and to the right of the head
    if (cx + size.w / 2 > stage.w - m) cx = crown.x - SIDE_SHIFT * size.w; // no room: the other side
  }
  let cy = crown.y - gapPx - size.h / 2;
  cx = clamp(cx, m + size.w / 2, stage.w - m - size.w / 2);
  cy = clamp(cy, m + size.h / 2, stage.h - m - size.h / 2);
  const tail = clamp(0.5 + (crown.x - cx) / size.w, 0.1, 0.9);
  return { cx, cy, tail, visible: i.onStage };
}

/** Within [lo, hi]; a range too small for the size centres it. */
function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
}

/**
 * A v2 companion's bubble, until its manifest carries an anchor (so the speech bubble
 * rides above the companion's head on OBS): the gap above the crown and the dots cloud's width, both in its on-screen heights. The D3's card values
 * (`library/props/d3/creature.json` `behaviour.anchors.bubble`), so the two companions read the same on one stage; the crown
 * itself is the body's own (the engine's `crownAt`), never a per-species offset.
 */
export const V2_BUBBLE = { gap: 0.08, width: 0.8 } as const;

/** The bubble's place on the stage now: its world centre and size, its tail, its box in stage pixels, and whether it shows. */
export interface StageBubble { visible: boolean; position: import('three').Vector3; worldW: number; worldH: number; tail: number; rectPx: { minX: number; maxX: number; minY: number; maxY: number } }
