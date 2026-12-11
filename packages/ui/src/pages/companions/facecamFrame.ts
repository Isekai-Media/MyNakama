/**
 * The face-cam frame's geometry in the studio (the owner, 2026-11-03: "click on the rectangle face cam on
 * the canvas, then they can move it, just like a typical square"). Everything is in canvas pixels of the streamer's OBS
 * canvas, which is the stage size: a frame stays inside the canvas, at least MIN_FACECAM_PX a side, and an edge that
 * comes within FRAME_SNAP_PX of the canvas edge snaps to it. The world's default box comes from its own scene data
 * through the engine's pure reader (avatar/stage/facecamRect.ts, read only), so nothing here names a world.
 */
import type { LibraryWorld } from '../../api/avatar.ts';
import { adjustableFacecam, defaultFacecamRect } from '../../avatar/stage/space/facecamRect.ts';
import type { WorldManifest } from '../../avatar/contracts/world.ts';
import { MIN_FACECAM_PX, type CanvasSizePx, type FacecamRectPx, type Pixels } from '../../lib/streamerSetup.ts';

/** An edge this close to the canvas edge (canvas pixels) lands on it. */
export const FRAME_SNAP_PX = 16;

export type FrameCorner = 'nw' | 'ne' | 'sw' | 'se';
export type FrameDrag = { kind: 'move' } | { kind: 'resize'; corner: FrameCorner };

/** The stage size as the canvas the frame is drawn on. */
export const canvasOf = (stage: Pixels): CanvasSizePx => ({ w: stage.width, h: stage.height });

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
/** A position snapped to 0 or to `max` when it is that close. */
const snap = (v: number, max: number): number => (Math.abs(v) < FRAME_SNAP_PX ? 0 : Math.abs(max - v) < FRAME_SNAP_PX ? max : v);

/** One side's span [lo, hi] after its moving edge went by `d`: the other edge stays, the span keeps the minimum. */
function resizeSpan(lo: number, hi: number, d: number, movesLow: boolean, size: number): [number, number] {
  if (movesLow) return [snap(clamp(lo + d, 0, hi - MIN_FACECAM_PX), size), hi];
  return [lo, snap(clamp(hi + d, lo + MIN_FACECAM_PX, size), size)];
}

/** The frame `start` after a drag of (dx, dy) canvas pixels: moved whole, or resized by one corner. */
export function dragFrame(start: FacecamRectPx, drag: FrameDrag, dx: number, dy: number, canvas: CanvasSizePx): FacecamRectPx {
  if (drag.kind === 'move') {
    const x = clamp(start.x + dx, 0, canvas.w - start.w);
    const y = clamp(start.y + dy, 0, canvas.h - start.h);
    return { x: snap(x, canvas.w - start.w), y: snap(y, canvas.h - start.h), w: start.w, h: start.h };
  }
  const [left, right] = resizeSpan(start.x, start.x + start.w, dx, drag.corner === 'nw' || drag.corner === 'sw', canvas.w);
  const [top, bottom] = resizeSpan(start.y, start.y + start.h, dy, drag.corner === 'nw' || drag.corner === 'ne', canvas.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Whole pixels (W3: nearest), at least the minimum, inside the canvas: what the daemon keeps. */
export function fitFrame(rect: FacecamRectPx, canvas: CanvasSizePx): FacecamRectPx {
  const w = clamp(Math.round(rect.w), MIN_FACECAM_PX, canvas.w);
  const h = clamp(Math.round(rect.h), MIN_FACECAM_PX, canvas.h);
  return { x: clamp(Math.round(rect.x), 0, canvas.w - w), y: clamp(Math.round(rect.y), 0, canvas.h - h), w, h };
}

/** The frame carried to another canvas (a stage size change), at the same place on it. */
export function scaleFrame(rect: FacecamRectPx, from: CanvasSizePx, to: CanvasSizePx): FacecamRectPx {
  const kx = to.w / from.w;
  const ky = to.h / from.h;
  return fitFrame({ x: rect.x * kx, y: rect.y * ky, w: rect.w * kx, h: rect.h * ky }, to);
}

/** The world's own face-cam box on this canvas, fitted; null on a world with no adjustable box (no frame there). */
export function facecamDefault(world: LibraryWorld | undefined, canvas: CanvasSizePx): FacecamRectPx | null {
  const box = adjustableFacecam((world?.meta ?? null) as WorldManifest | null);
  return box ? fitFrame(defaultFacecamRect(box, canvas), canvas) : null;
}
