/**
 * Per-clip variation in the machine (docs/engine/contracts/VARIATION.md, frozen): the species' tolerances file read into
 * a lookup, and the eased rate the base loop plays at between its seams' draws.
 *
 * What the machine varies (inside each clip's row, and only there): a one-shot's speed and amplitude, drawn once per
 * play, its end timed by the drawn speed; an edge's speed; the base loop's speed, drawn at each seam and eased over
 * `easeSeconds`, its amplitude drawn once each time it is entered. Not varied (not yet): rest loops, locomotion (its
 * travel speed would have to follow), turns, mirror and phase. Leaving a knob at 1 is always inside a published range.
 */
import { NO_VARIATION, VARIATION_PIN, resolveTolerance, validateTolerances, type ClipVariation, type Tolerances } from '../../contracts/variation.ts';

/** A tolerances file as a lookup (null when there is none, or it is refused, with the reasons logged). */
export function variationFrom(raw: unknown, warn: (msg: string) => void = () => undefined): ((clip: string) => ClipVariation) | null {
  if (raw === undefined || raw === null) return null;
  const errors = validateTolerances(raw);
  if (errors.length) { warn(`tolerances refused: ${errors.join('; ')}`); return null; }
  const t = raw as Tolerances;
  return (clip) => (t.clips[clip] ? resolveTolerance(t, clip) : NO_VARIATION);
}

/**
 * A playback rate that eases linearly from where it is to a new draw over `ease` seconds (never a jump), with exact
 * maps between wall time and clip time, so a loop's seams are timed exactly while its speed changes.
 */
export class EasedRate {
  private from = 1;
  private to = 1;
  /** Seconds into the ease (Infinity: settled). */
  private t = Infinity;

  constructor(private readonly ease: number = VARIATION_PIN.easeSeconds) {}

  get now(): number { return this.t >= this.ease ? this.to : this.from + ((this.to - this.from) * this.t) / this.ease; }
  /** Settle at a rate at once (a loop entered fresh). */
  set(rate: number): void { this.from = this.to = rate; this.t = Infinity; }
  /** Ease from the rate now to a new one. */
  retarget(rate: number): void { if (rate === this.now && this.t >= this.ease) return; this.from = this.now; this.to = rate; this.t = 0; }

  /** Clip seconds covered in `wall` seconds from now. */
  clipIn(wall: number): number {
    let clip = 0, w = wall;
    if (this.t < this.ease) {
      const a = Math.min(w, this.ease - this.t), k = (this.to - this.from) / this.ease;
      clip += this.from * a + (k * ((this.t + a) ** 2 - this.t ** 2)) / 2;
      w -= a;
    }
    return clip + this.to * w;
  }

  /** Wall seconds from now until `clip` clip seconds have played. */
  wallFor(clip: number): number {
    if (clip <= 0) return 0;
    let wall = 0, left = clip;
    if (this.t < this.ease) {
      const span = this.ease - this.t, inEase = this.clipIn(span);
      if (left <= inEase) {
        // from·a + k((t + a)² − t²)/2 = left  →  (k/2)a² + (from + k t)a − left = 0
        const k = (this.to - this.from) / this.ease, b = this.from + k * this.t;
        if (Math.abs(k) < 1e-12) return left / b;
        return (-b + Math.sqrt(b * b + 2 * k * left)) / k;
      }
      wall = span;
      left -= inEase;
    }
    return wall + left / this.to;
  }

  /** Move `wall` seconds on; returns the clip seconds covered. */
  advance(wall: number): number {
    const clip = this.clipIn(wall);
    this.t = this.t >= this.ease ? Infinity : this.t + wall;
    return clip;
  }
}
