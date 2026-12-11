import type { FrameRate } from '../avatar/renderer/renderReadout.ts';

/** How often the counter reads the renderer: ONE interval, never faster than 250 ms. Never a requestAnimationFrame loop:
 *  on the desktop's layered window every animation frame presents, so a rAF loop would cost GPU and change what it measures. */
export const FPS_COUNTER_EVERY_MS = 500;
/** How far right of the head the counter sits, page pixels. */
const GAP_PX = 32;
/** The counter's room (a one-line pill), kept inside the stage by this much. */
const BOX = { width: 128, height: 24 } as const;
const MARGIN_PX = 8;

export type Point = { x: number; y: number };
type Size = { w: number; h: number };
/** What the page shows: the words, and the top-left corner of the counter in page pixels. */
export interface FpsCounterView { label: string; x: number; y: number }

/** "60 fps · low 30": the rate over the last second, and the lowest over the last five (stage 1's FrameRate). */
export function fpsCounterLabel(rate: FrameRate): string {
  return `${Math.round(rate.fps)} fps · low ${Math.round(rate.lowFps)}`;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Beside the head (to its right, centred on it), kept inside the stage; no head to read is the top-left corner. */
export function fpsCounterAt(head: Point | null, stage: Size): Point {
  if (!head || !Number.isFinite(head.x) || !Number.isFinite(head.y)) return { x: MARGIN_PX, y: MARGIN_PX };
  return {
    x: Math.round(clamp(head.x + GAP_PX, MARGIN_PX, stage.w - BOX.width - MARGIN_PX)),
    y: Math.round(clamp(head.y - BOX.height / 2, MARGIN_PX, stage.h - BOX.height - MARGIN_PX)),
  };
}

export interface FpsCounterDeps {
  /** The renderer's frame rate (useAvatarStage's `frameRate()`); null before a renderer exists. */
  read: () => FrameRate | null;
  /** The head, page pixels; null when it cannot be read. */
  anchor: () => Point | null;
  stage: () => Size;
  /** Starts the one interval; returns its stop. */
  every: (ms: number, fn: () => void) => () => void;
  /** Told only when what the counter shows changes; null hides it. */
  show: (view: FpsCounterView | null) => void;
}

function safely<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

/** Reads at once, then every FPS_COUNTER_EVERY_MS: the label and the place, passed on only when they change. Returns
 *  the stop. Each read is the renderer's readout (a small object), no GPU work. */
export function runFpsCounter({ read, anchor, stage, every, show }: FpsCounterDeps): () => void {
  let last: string | null = null;
  const tick = () => {
    const rate = safely(read);
    if (!rate) {
      if (last !== null) show(null);
      last = null;
      return;
    }
    const at = fpsCounterAt(safely(anchor), stage());
    const view = { label: fpsCounterLabel(rate), ...at };
    const key = `${view.label}|${view.x}|${view.y}`;
    if (key === last) return;
    last = key;
    show(view);
  };
  tick();
  return every(FPS_COUNTER_EVERY_MS, tick);
}
