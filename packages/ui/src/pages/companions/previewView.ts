/**
 * The studio's view of its OBS preview, as data (2026-10-28: "zoom in and out of not just the canvas, but also
 * the frame that holds the canvas"). Two zoom levels that never mix:
 * - the FRAME zoom scales the whole canvas inside the frame (1 = fitted to the frame), from buttons, plus and minus,
 *   and the wheel outside the canvas;
 * - the CAMERA (orbit, pan, dolly) moves the preview's 3D camera through the bridge's `camera` op, from drags and
 *   the wheel inside the canvas.
 * Both are the session's only: nothing here is saved or reaches the OBS source.
 */
import type { PreviewCameraMove } from '../../lib/previewBridge.ts';

interface Room { width: number; height: number }

/** The element is on screen (it has a box): false while the studio is hidden behind another section (`display: none`),
 *  so its window-wide keys leave the other section alone. */
export function onScreen(el: { getClientRects(): { length: number } } | null): boolean {
  return (el?.getClientRects().length ?? 0) > 0;
}

/** The room the preview fits into: a new measure, unless the box collapsed to nothing (the studio hidden behind another
 *  section, `display: none`), which keeps the last one, so the preview's frame stays mounted while the studio is away. */
export function measuredRoom<R extends Room>(last: R, next: R): R {
  return next.width > 0 && next.height > 0 ? next : last;
}

/** The frame zoom's range and its button step (1 = the canvas fitted to the frame). */
export const FRAME_ZOOM = Object.freeze({ min: 0.25, max: 4, fit: 1, step: 1.25 });
/** Wheel pixels to a zoom: per pixel of the wheel, and per pixel of a touchpad pinch (which reports small deltas). */
const WHEEL_ZOOM_PER_PX = 0.0015;
const PINCH_ZOOM_PER_PX = 0.01;
/** A wheel line and a wheel page, in pixels (WheelEvent.deltaMode 1 and 2). */
const LINE_PX = 16;
const PAGE_PX = 800;
/** Radians per pixel of an orbit drag (the renderer's own rate), and the fine modifier's share of it. */
const ORBIT_RAD_PER_PX = 0.01;
const FINE_ORBIT = 0.25;
/** The camera's distance per wheel pixel (the renderer's own rate) and per pinch pixel. */
const DOLLY_PER_PX = 0.001;
const DOLLY_PINCH_PER_PX = 0.01;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return FRAME_ZOOM.fit;
  return Math.min(FRAME_ZOOM.max, Math.max(FRAME_ZOOM.min, zoom));
}

/** One button press or key: a step in or out, landing exactly on the fit when it passes near it. */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const next = clampZoom(zoom * FRAME_ZOOM.step ** dir);
  return Math.abs(next - FRAME_ZOOM.fit) < 1e-6 ? FRAME_ZOOM.fit : next;
}

/** A wheel delta in pixels, whatever unit the device reports. */
export function wheelPixels(delta: number, deltaMode: number): number {
  if (!Number.isFinite(delta)) return 0;
  return delta * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? PAGE_PX : 1);
}

/** The wheel's frame zoom: smooth, up is in (a negative delta), and a pinch moves further per pixel. */
export function wheelZoom(zoom: number, deltaPx: number, pinch: boolean): number {
  return clampZoom(zoom * Math.exp(-deltaPx * (pinch ? PINCH_ZOOM_PER_PX : WHEEL_ZOOM_PER_PX)));
}

export function zoomPercent(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

export type WheelZone = 'camera' | 'frame';

interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Which zoom the wheel drives at this point of the frame: the camera inside the canvas (when the preview has a
 *  camera to move), the frame everywhere else. */
export function wheelZone(point: { x: number; y: number }, canvas: ScreenRect | null, cameraOn: boolean): WheelZone {
  if (!cameraOn || !canvas) return 'frame';
  const inside = point.x >= canvas.left && point.x <= canvas.right && point.y >= canvas.top && point.y <= canvas.bottom;
  return inside ? 'camera' : 'frame';
}

type FrameKey = 'in' | 'out' | 'fit';

/** Plus and minus zoom the frame and 0 fits it; a Ctrl, Cmd or Alt combination stays the system's (the window zoom). */
export function frameKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): FrameKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === '+' || e.key === '=') return 'in';
  if (e.key === '-' || e.key === '_') return 'out';
  if (e.key === '0') return 'fit';
  return null;
}

export type DragMode = 'orbit' | 'pan';

/** Left drags orbit; right and middle drags pan. */
export function dragMode(button: number): DragMode | null {
  if (button === 0) return 'orbit';
  if (button === 1 || button === 2) return 'pan';
  return null;
}

/** An orbit drag of (dx, dy) screen pixels: added to the azimuth and the polar angle, as the renderer turns. */
export function orbitMove(dx: number, dy: number, fine: boolean): PreviewCameraMove {
  const k = ORBIT_RAD_PER_PX * (fine ? FINE_ORBIT : 1);
  return { orbit: [-dx * k, -dy * k] };
}

/** A pan drag of (dx, dy) screen pixels, in the stage's own pixels (the shown canvas is scaled by `scale`). */
export function panMove(dx: number, dy: number, scale: number): PreviewCameraMove {
  if (!(scale > 0)) return {};
  return { pan: [dx / scale, dy / scale] };
}

/** The wheel inside the canvas: a distance factor (wheel down is farther, as the renderer zooms). */
export function dollyMove(deltaPx: number, pinch: boolean): PreviewCameraMove {
  if (deltaPx === 0) return {};
  return { dolly: Math.exp(deltaPx * (pinch ? DOLLY_PINCH_PER_PX : DOLLY_PER_PX)) };
}

/** Two moves gathered within one frame as one: orbits and pans add, dollies multiply. */
export function mergeMoves(a: PreviewCameraMove, b: PreviewCameraMove): PreviewCameraMove {
  const out: PreviewCameraMove = {};
  const orbit = sum(a.orbit, b.orbit);
  const pan = sum(a.pan, b.pan);
  if (orbit) out.orbit = orbit;
  if (pan) out.pan = pan;
  if (a.dolly !== undefined || b.dolly !== undefined) out.dolly = (a.dolly ?? 1) * (b.dolly ?? 1);
  return out;
}

function sum(a: [number, number] | undefined, b: [number, number] | undefined): [number, number] | undefined {
  if (!a) return b ? [b[0], b[1]] : undefined;
  if (!b) return [a[0], a[1]];
  return [a[0] + b[0], a[1] + b[1]];
}
