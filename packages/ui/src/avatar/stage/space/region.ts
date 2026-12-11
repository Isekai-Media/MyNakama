/**
 * The region canvas: on a stage with nothing to draw but the companion (no world geometry:
 * the desktop, a bare OBS stage), the canvas need only cover a box around it. The box has a fixed size (every pose it
 * may take, its shadow, a margin; it grows only when a pose needs more) and moves with the companion, clamped to the
 * stage. The camera renders exactly that window of the full view (setViewOffset), so every pixel lands where it would
 * on the full canvas at the same pixel ratio: nothing visible changes, and each frame clears, draws and composites a
 * small canvas instead of a 4K one. Pure; stage pixels from the top-left.
 */
import type { StageSizePx } from '../../contracts/stage.ts';

export interface Rect { minX: number; maxX: number; minY: number; maxY: number }
export interface Region { x: number; y: number; w: number; h: number }

/** Room around everything the region holds, stage pixels (antialiased edges, a breath, a tail flick between frames). */
export const REGION_MARGIN_PX = 24;
/** Sizes round up to this many pixels, so small growth never reallocates the canvas. */
const ROUND_PX = 16;

const up = (v: number) => Math.ceil(v / ROUND_PX) * ROUND_PX;

/** The size that holds every rect given (each with the margin round it), rounded up, at most the stage. */
export function regionSize(rects: Rect[], stage: StageSizePx): { w: number; h: number } {
  const w = Math.max(0, ...rects.map((r) => r.maxX - r.minX)), h = Math.max(0, ...rects.map((r) => r.maxY - r.minY));
  return { w: Math.min(stage.widthPx, up(w + 2 * REGION_MARGIN_PX)), h: Math.min(stage.heightPx, up(h + 2 * REGION_MARGIN_PX)) };
}

/** Where a region of this size sits: centred on the rect, in whole pixels, clamped to the stage. */
export function regionAt(rect: Rect, size: { w: number; h: number }, stage: StageSizePx): Region {
  const cx = (rect.minX + rect.maxX) / 2, cy = (rect.minY + rect.maxY) / 2;
  const x = Math.round(Math.min(stage.widthPx - size.w, Math.max(0, cx - size.w / 2)));
  const y = Math.round(Math.min(stage.heightPx - size.h, Math.max(0, cy - size.h / 2)));
  return { x, y, w: size.w, h: size.h };
}

/**
 * Hysteresis placement: keeps `prev` unchanged while `rect` (padded by `margin`, clipped to the stage)
 * still fits inside `prev` at the same `{ w, h }`. Avoids per-frame CSS transform and view-offset churn
 * while standing, breathing, or tail-wagging in place, and re-centres cleanly only when the body nears an edge.
 */
/** A region size grown to hold `need`, in `quantum` px steps (a wide wing flap or stretch grows it once, not every frame), never past the stage; the same object when it already holds it. */
export function growRegion(size: { w: number; h: number }, need: { w: number; h: number }, stage: StageSizePx, quantum = 64): { w: number; h: number } {
  if (need.w <= size.w && need.h <= size.h) return size;
  const w = need.w > size.w ? Math.min(stage.widthPx, Math.ceil(need.w / quantum) * quantum) : size.w;
  const h = need.h > size.h ? Math.min(stage.heightPx, Math.ceil(need.h / quantum) * quantum) : size.h;
  return { w: Math.max(size.w, w), h: Math.max(size.h, h) };
}

export function regionStick(
  rect: Rect,
  prev: Region | null,
  size: { w: number; h: number },
  stage: StageSizePx,
  margin = REGION_MARGIN_PX,
): Region {
  if (prev && prev.w === size.w && prev.h === size.h && prev.x >= 0 && prev.y >= 0 && prev.x + prev.w <= stage.widthPx && prev.y + prev.h <= stage.heightPx) {
    const needMinX = Math.max(0, rect.minX - margin);
    const needMaxX = Math.min(stage.widthPx, rect.maxX + margin);
    const needMinY = Math.max(0, rect.minY - margin);
    const needMaxY = Math.min(stage.heightPx, rect.maxY + margin);
    if (needMinX >= prev.x && needMaxX <= prev.x + prev.w && needMinY >= prev.y && needMaxY <= prev.y + prev.h) {
      return prev;
    }
  }
  return regionAt(rect, size, stage);
}

/** The union of rects. */
export function unionRect(a: Rect, b: Rect): Rect {
  return { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY) };
}
