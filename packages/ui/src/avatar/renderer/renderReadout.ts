/**
 * How the renderer draws, chosen once at start, and what a frame costs (the rendering review's first batch, 2026-12-06).
 *
 * - The set-up (C1, C2, P2): the pixel ratio is the screen's, capped (1.5 by default, a `RendererOptions` setting);
 *   MSAA only under ratio 1.5 (at 1.5 and above the edge is already fine and smoothing is the frame's dearest cost);
 *   low power only when asked (the light tier's, off until the tier setting exists). All three are fixed when the
 *   canvas's context is made.
 * - The readout (M1): three's `renderer.info`, the canvas, the ratio and the draw times of the last 10 s, as one
 *   record and one log line, so a seat measures the app without driving its window. Pure: the renderer feeds it.
 */

/** The default cap on the drawing pixel ratio (C2): a 4K screen at 200 % draws at 1.5, not 2. */
export const PIXEL_RATIO_CAP = 1.5;
/** MSAA is on below this pixel ratio and off at it and above (C1). */
const MSAA_BELOW_RATIO = 1.5;
/** The readout's window of draw times, and how often the debug switch writes it. */
export const READOUT_WINDOW_MS = 10_000;
export const READOUT_EVERY_MS = 10_000;

interface RenderSetupOptions {
  /** The cap on the drawing pixel ratio; absent or not a positive number: `PIXEL_RATIO_CAP`. */
  pixelRatioCap?: number;
  /** Ask the browser for the low-power graphics chip (the light tier's; off by default). */
  lowPower?: boolean;
}

export interface RenderSetup {
  pixelRatio: number;
  antialias: boolean;
  /** Absent: none asked (the browser's default). */
  powerPreference?: 'low-power';
}

/** The set-up for a screen of `devicePixelRatio` (C1, C2, P2). */
export function chooseRenderSetup(devicePixelRatio: number, opts: RenderSetupOptions): RenderSetup {
  const cap = typeof opts.pixelRatioCap === 'number' && opts.pixelRatioCap > 0 && Number.isFinite(opts.pixelRatioCap) ? opts.pixelRatioCap : PIXEL_RATIO_CAP;
  const dpr = devicePixelRatio > 0 && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  const pixelRatio = Math.min(dpr, cap);
  return { pixelRatio, antialias: pixelRatio < MSAA_BELOW_RATIO, ...(opts.lowPower ? { powerPreference: 'low-power' as const } : {}) };
}

/** The FPS counter's windows (stage 1, 2026-12-10): the rate over the last second, its low over the last five. */
export const FPS_WINDOW_MS = 1_000;
export const FPS_LOW_WINDOW_MS = 5_000;

/**
 * The companion's frame rate from the frames really drawn (after the governor's pacing and the frame cap).
 * - `fps`: the draws of the last `FPS_WINDOW_MS`.
 * - `lowFps`: over the last `FPS_LOW_WINDOW_MS`, `1000 /` the longest gap between two consecutive draws (a gap counts
 *   while its closing draw is in the window; the gap from the last draw to now included), rounded down; 0 when nothing
 *   was drawn in the window. One dropped frame at 60 reads low 30 for five seconds: the dip stays readable after it.
 */
export interface FrameRate { fps: number; lowFps: number }

/** The draw-time stats of the readout's window, with the frame rate read from the same samples. */
export interface DrawStats extends FrameRate { mean: number; worst: number; n: number }

/** A rate a float gap of exactly 1000/k ms reads as k, not k−1 (rounded down, past the float noise). */
const RATE_EPSILON = 1e-6;

/** The draw times of the last `READOUT_WINDOW_MS`: at most a few hundred samples at the governor's 30 fps. */
export class DrawTimes {
  private at: number[] = [];
  private ms: number[] = [];
  /** The newest draw that left the window: the opening draw of the first kept sample's gap. */
  private dropped = Number.NaN;

  note(now: number, ms: number): void {
    if (!(ms >= 0) || !Number.isFinite(ms)) return;
    this.at.push(now);
    this.ms.push(ms);
    this.drop(now);
  }

  stats(now: number): DrawStats {
    const rate = this.rate(now);
    const n = this.ms.length;
    if (!n) return { mean: 0, worst: 0, n: 0, ...rate };
    let sum = 0, worst = 0;
    for (const m of this.ms) { sum += m; if (m > worst) worst = m; }
    return { mean: sum / n, worst, n, ...rate };
  }

  /** The rate and its recent low at `now` (`FrameRate`). Read work only: a draw still costs one push. */
  rate(now: number): FrameRate {
    this.drop(now);
    let fps = 0, longest = -1;
    for (let i = this.at.length - 1; i >= 0; i--) {
      const t = this.at[i]!;
      if (now - t >= FPS_LOW_WINDOW_MS) break;
      if (now - t < FPS_WINDOW_MS && t <= now) fps++;
      const before = i > 0 ? this.at[i - 1]! : this.dropped;
      if (Number.isFinite(before) && t - before > longest) longest = t - before;
    }
    const last = this.at[this.at.length - 1];
    if (last === undefined || now - last >= FPS_LOW_WINDOW_MS) return { fps: 0, lowFps: 0 };
    longest = Math.max(longest, now - last);
    // One draw read at its own instant has no gap yet: its low is its rate.
    const lowFps = longest > 0 ? Math.floor(1000 / longest + RATE_EPSILON) : fps;
    return { fps, lowFps };
  }

  private drop(now: number): void {
    let i = 0;
    while (i < this.at.length && now - this.at[i]! >= READOUT_WINDOW_MS) i++;
    if (i) { this.dropped = this.at[i - 1]!; this.at.splice(0, i); this.ms.splice(0, i); }
  }
}

/** The part of three's `WebGLRenderer.info` the readout reads (absent on a test double: zeros). */
interface RenderInfoLike {
  render?: { calls?: number; triangles?: number };
  memory?: { textures?: number; geometries?: number };
}

export interface RenderReadout {
  draws: number;
  triangles: number;
  textures: number;
  geometries: number;
  /** The drawing buffer, `WxH` device pixels (the region canvas's box, or the whole stage). */
  canvas: string;
  canvasPixels: number;
  pixelRatio: number;
  meanMs: number;
  worstMs: number;
  samples: number;
  msaa: boolean;
  lowPower: boolean;
  /** The FPS counter's two numbers (`FrameRate`), from the same draw times. */
  fps: number;
  lowFps: number;
}

export function readRender(
  info: RenderInfoLike | undefined,
  canvas: { width: number; height: number },
  pixelRatio: number,
  times: DrawStats,
  setup: Pick<RenderSetup, 'antialias' | 'powerPreference'>,
): RenderReadout {
  const w = canvas.width || 0, h = canvas.height || 0;
  return {
    draws: info?.render?.calls ?? 0,
    triangles: info?.render?.triangles ?? 0,
    textures: info?.memory?.textures ?? 0,
    geometries: info?.memory?.geometries ?? 0,
    canvas: `${w}x${h}`,
    canvasPixels: w * h,
    pixelRatio,
    meanMs: times.mean,
    worstMs: times.worst,
    samples: times.n,
    msaa: setup.antialias,
    lowPower: setup.powerPreference === 'low-power',
    fps: times.fps,
    lowFps: times.lowFps,
  };
}

/** One line a seat can grep for (`render readout`), and why it was written (`companion load`, `debug`). */
export function readoutLine(r: RenderReadout, why: string): string {
  return `render readout (${why}): draws ${r.draws}, triangles ${r.triangles}, textures ${r.textures}, geometries ${r.geometries}, `
    + `canvas ${r.canvas} (${r.canvasPixels} px), pixel ratio ${r.pixelRatio}, `
    + `draw mean ${r.meanMs.toFixed(3)} ms worst ${r.worstMs.toFixed(3)} ms over ${READOUT_WINDOW_MS / 1000} s (${r.samples} draws), `
    + `msaa ${r.msaa ? 'on' : 'off'}, power ${r.lowPower ? 'low' : 'default'}`;
}

/** The debug switch from the page's address (`?renderReadout=1`) or its storage (`nakama.renderReadout` = `1`). */
export function readoutSwitchedOn(): boolean {
  try {
    const g = globalThis as { location?: { search?: string }; localStorage?: { getItem(k: string): string | null } };
    if (g.location?.search && new URLSearchParams(g.location.search).get('renderReadout') === '1') return true;
    return g.localStorage?.getItem('nakama.renderReadout') === '1';
  } catch {
    return false;
  }
}
