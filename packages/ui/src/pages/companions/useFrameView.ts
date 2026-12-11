import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PreviewCameraMove } from '../../lib/previewBridge.ts';
import {
  FRAME_ZOOM,
  dollyMove,
  dragMode,
  frameKey,
  onScreen,
  mergeMoves,
  orbitMove,
  panMove,
  stepZoom,
  wheelPixels,
  wheelZone,
  wheelZoom,
  type DragMode,
  type WheelZone,
} from './previewView.ts';

export interface FrameView {
  /** The frame zoom (1 = fitted) and the canvas's shown scale (the fit times the zoom). */
  zoom: number;
  scale: number;
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  /** The frame (the scrolling box that holds the canvas) and the canvas's gesture layer. */
  frame: React.RefObject<HTMLDivElement | null>;
  layer: React.RefObject<HTMLDivElement | null>;
  /** The zone the wheel drives under the pointer (null: the pointer is not over the frame). */
  zone: WheelZone | null;
  /** The camera drag under way (for the cursor). */
  drag: DragMode | null;
  onFramePointerMove: (e: React.PointerEvent) => void;
  onFramePointerLeave: () => void;
  layerHandlers: {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerUp: (e: React.PointerEvent) => void;
    onPointerCancel: (e: React.PointerEvent) => void;
    onContextMenu: (e: React.MouseEvent) => void;
  };
}

const EDITABLE = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && (EDITABLE.has(t.tagName) || t.isContentEditable);
const rectOf = (el: HTMLElement | null) => el?.getBoundingClientRect() ?? null;

/**
 * The OBS preview's two zooms (previewView.ts): the frame zoom from buttons, plus and minus, and the wheel outside the
 * canvas; the camera from drags (left orbits, Shift for a fine orbit, right or middle pans) and the wheel inside the
 * canvas, gathered into one bridge `camera` message a frame. A touchpad pinch is a wheel with Ctrl, mapped the same.
 * Session state only: a remount starts fitted, and the camera is the preview's own.
 */
export function useFrameView(fitScale: number, cameraOn: boolean, sendCamera: (move: PreviewCameraMove) => void): FrameView {
  const [zoom, setZoom] = useState<number>(FRAME_ZOOM.fit);
  const [zone, setZone] = useState<WheelZone | null>(null);
  const [drag, setDrag] = useState<DragMode | null>(null);
  const frame = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const scale = fitScale * zoom;

  // The scroll keeps its centre across a zoom, so the part looked at stays in view.
  const centre = useRef<{ x: number; y: number } | null>(null);
  const zoomTo = useCallback((next: (z: number) => number) => {
    const el = frame.current;
    if (el && el.scrollWidth > 0 && el.scrollHeight > 0) {
      centre.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
    }
    setZoom(next);
  }, []);
  useLayoutEffect(() => {
    const el = frame.current, c = centre.current;
    centre.current = null;
    if (!el || !c) return;
    el.scrollLeft = c.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = c.y * el.scrollHeight - el.clientHeight / 2;
  }, [zoom]);

  // Camera moves gathered over a frame: one message a frame, however fast the pointer reports.
  const pending = useRef<PreviewCameraMove>({});
  const raf = useRef<number | null>(null);
  const send = useRef(sendCamera);
  send.current = sendCamera;
  const queue = useCallback((move: PreviewCameraMove) => {
    if (Object.keys(move).length === 0) return;
    pending.current = mergeMoves(pending.current, move);
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      const out = pending.current;
      pending.current = {};
      if (Object.keys(out).length > 0) send.current(out);
    });
  }, []);
  useEffect(() => () => { if (raf.current !== null) cancelAnimationFrame(raf.current); }, []);

  // The wheel: one listener on the frame (not passive, so the page does not scroll or zoom), routed by its zone.
  const cameraOnRef = useRef(cameraOn);
  cameraOnRef.current = cameraOn;
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const px = wheelPixels(e.deltaY, e.deltaMode);
      const pinch = e.ctrlKey;
      if (wheelZone({ x: e.clientX, y: e.clientY }, rectOf(layer.current), cameraOnRef.current) === 'camera') queue(dollyMove(px, pinch));
      else zoomTo((z) => wheelZoom(z, px, pinch));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [queue, zoomTo]);

  // Plus, minus and 0, anywhere but a text field, while the studio shows (hidden, it leaves the keys to the section).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTyping(e.target) || !onScreen(frame.current)) return;
      const k = frameKey(e);
      if (!k) return;
      e.preventDefault();
      zoomTo((z) => (k === 'fit' ? FRAME_ZOOM.fit : stepZoom(z, k === 'in' ? 1 : -1)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomTo]);

  const last = useRef<{ x: number; y: number } | null>(null);
  const end = (e: React.PointerEvent): void => {
    if (layer.current?.hasPointerCapture?.(e.pointerId)) layer.current.releasePointerCapture(e.pointerId);
    last.current = null;
    setDrag(null);
  };

  return {
    zoom,
    scale,
    zoomIn: useCallback(() => zoomTo((z) => stepZoom(z, 1)), [zoomTo]),
    zoomOut: useCallback(() => zoomTo((z) => stepZoom(z, -1)), [zoomTo]),
    fit: useCallback(() => zoomTo(() => FRAME_ZOOM.fit), [zoomTo]),
    frame,
    layer,
    zone,
    drag,
    onFramePointerMove: (e) => {
      const next = wheelZone({ x: e.clientX, y: e.clientY }, rectOf(layer.current), cameraOn);
      if (next !== zone) setZone(next);
    },
    onFramePointerLeave: () => setZone(null),
    layerHandlers: {
      onPointerDown: (e) => {
        const mode = cameraOn ? dragMode(e.button) : null;
        if (!mode) return;
        e.preventDefault();
        layer.current?.setPointerCapture?.(e.pointerId);
        last.current = { x: e.clientX, y: e.clientY };
        setDrag(mode);
      },
      onPointerMove: (e) => {
        const from = last.current;
        if (!from || !drag) return;
        const dx = e.clientX - from.x, dy = e.clientY - from.y;
        last.current = { x: e.clientX, y: e.clientY };
        queue(drag === 'orbit' ? orbitMove(dx, dy, e.shiftKey) : panMove(dx, dy, scale));
      },
      onPointerUp: end,
      onPointerCancel: end,
      onContextMenu: (e) => e.preventDefault(),
    },
  };
}
