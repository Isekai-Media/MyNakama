/**
 * The whisper logo's entrance (reference sheet 01 is TIMING only): the two whispers drift in from
 * a little apart, the small one leans into the big one, one soft bloom of the glow, settle. The
 * motion moves the REAL brand vector's own paths (brand/NakamaLogo-small.svg), and the hold is
 * the shaded PNG master, as the brand README requires at large sizes. Nothing is redrawn.
 */

export const WHISPER_MOTION_MS = { entrance: 3000, hold: 700, crossfade: 400 } as const;

/** A layer's pose: translation in the SVG's user units (viewBox 32), rotation in degrees. */
interface WhisperPose {
  x: number;
  y: number;
  rotate: number;
  opacity: number;
}

interface WhisperKeyframe {
  name: 'approach' | 'closeness' | 'lean' | 'nestle' | 'settle';
  /** 0..1 of the entrance. */
  at: number;
  big: WhisperPose;
  small: WhisperPose;
  /** The glow behind the mark, 0..1: one bloom. */
  glow: number;
}

export const WHISPER_KEYFRAMES: readonly WhisperKeyframe[] = [
  { name: 'approach', at: 0, big: { x: -2.5, y: -1.5, rotate: -4, opacity: 0 }, small: { x: 5, y: 3, rotate: 10, opacity: 0 }, glow: 0 },
  { name: 'closeness', at: 0.35, big: { x: -1, y: -0.5, rotate: -2, opacity: 1 }, small: { x: 2.2, y: 1.2, rotate: 6, opacity: 1 }, glow: 0.2 },
  { name: 'lean', at: 0.6, big: { x: -0.3, y: 0, rotate: -1, opacity: 1 }, small: { x: 0.6, y: 0.3, rotate: -5, opacity: 1 }, glow: 0.5 },
  { name: 'nestle', at: 0.8, big: { x: 0, y: 0, rotate: 0.5, opacity: 1 }, small: { x: -0.2, y: 0, rotate: -2, opacity: 1 }, glow: 1 },
  { name: 'settle', at: 1, big: { x: 0, y: 0, rotate: 0, opacity: 1 }, small: { x: 0, y: 0, rotate: 0, opacity: 1 }, glow: 0.35 },
];

interface IntroPlan {
  animate: boolean;
  durationMs: number;
  skippable: boolean;
}

/** Short and skippable after the first time; reduced motion shows the original logo still. */
export function introPlan(opts: { reducedMotion: boolean; seenBefore: boolean }): IntroPlan {
  if (opts.reducedMotion) return { animate: false, durationMs: WHISPER_MOTION_MS.hold, skippable: true };
  return { animate: true, durationMs: WHISPER_MOTION_MS.entrance + WHISPER_MOTION_MS.hold, skippable: opts.seenBefore };
}

interface WhisperLayers {
  viewBox: string;
  defs: string;
  /** The sheltering tail, the big head and its closed eyes, in drawing order. */
  big: string[];
  /** The small head and its eyes. */
  small: string[];
}

/** Count of the brand file's top-level drawn elements that make the big whisper (the rest are
 *  the small one). The brand SVG draws: tail, big head, big eyes, small head, small eyes. */
const BIG_WHISPER_ELEMENTS = 3;
const VIEWBOX = /viewBox="([^"]+)"/;
const DEFS = /<defs>[\s\S]*?<\/defs>/;
const DRAWN = /<path\b[^>]*\/>|<g\b[^>]*>[\s\S]*?<\/g>/g;

/** Split the brand SVG's own elements into the two whispers (string slices, never redrawn). */
export function splitWhispers(svg: string): WhisperLayers {
  const body = svg.replace(DEFS, '');
  const drawn = body.match(DRAWN) ?? [];
  return {
    viewBox: VIEWBOX.exec(svg)?.[1] ?? '0 0 32 32',
    defs: DEFS.exec(svg)?.[0] ?? '',
    big: drawn.slice(0, BIG_WHISPER_ELEMENTS),
    small: drawn.slice(BIG_WHISPER_ELEMENTS),
  };
}

const pct = (at: number) => `${Math.round(at * 100)}%`;
const pose = (p: WhisperPose) => `transform: translate(${p.x}px, ${p.y}px) rotate(${p.rotate}deg); opacity: ${p.opacity};`;

/** The keyframes as CSS (one rule per layer and one for the glow). */
export function whisperKeyframesCss(): string {
  const big = WHISPER_KEYFRAMES.map((k) => `${pct(k.at)} { ${pose(k.big)} }`).join(' ');
  const small = WHISPER_KEYFRAMES.map((k) => `${pct(k.at)} { ${pose(k.small)} }`).join(' ');
  const glow = WHISPER_KEYFRAMES.map((k) => `${pct(k.at)} { opacity: ${k.glow}; }`).join(' ');
  return `@keyframes nakama-whisper-big { ${big} } @keyframes nakama-whisper-small { ${small} } @keyframes nakama-whisper-glow { ${glow} }`;
}
