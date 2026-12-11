/**
 * The OBS sources the streamer marked (slice C), as the stage frame sees them:
 * pure geometry, no three.js, no engine. A marked rectangle arrives in OBS canvas pixels (`StageMarkedSources`); it is
 * mapped on to the overlay's picture by the canvas size it carries, and every answer here is about the PICTURE: the
 * overlay is drawn over OBS's sources, so a body is "over" a source exactly when its drawn box overlaps that rectangle on
 * screen, at whatever depth it stands.
 *
 * The body is its swept box (v2Frame.ts's metrics: a radius `r` around its anchor, a height), projected through the frame
 * (frame.ts `project`). A depth band is judged at both its ends and at both sides of the body's circle, the extremes of a
 * projection that is monotone in depth, so an answer holds for every depth inside the band.
 */
import { MAX_MARKS_PER_SCENE, type SourceMark, type StageMarkedSources } from '@nakama/contracts/settings';
import { MOVE_NAME } from '@nakama/contracts/body';
import type { RoamBounds } from '../../companion/behaviour.ts';
import type { StageFrame } from '../space/frame.ts';

/** A rectangle of the overlay's picture, pixels, origin top-left, +y down. */
export interface PictureRect { x0: number; x1: number; y0: number; y1: number }
/** One marked source on this picture: its move name (respelled), what it is marked, and its rectangle. */
export interface MarkedThing {
  name: string; mark: SourceMark; rect: PictureRect;
  /** A no-movement zone of the picture (v2Picture.ts), not an OBS source: the scene list names it its own way. */
  zone?: true;
}

/** A respelled name is cut to this (MOVE_NAME's own limit, room left for a `_2` suffix). */
const NAME_MAX = 36;

/**
 * An OBS source's name as a move name (names are outside text: data only, never a phrase): lower case, every run of
 * other characters one `_`, a leading digit given `source_`, cut to the pattern's length, and never a name already
 * taken (the stage's own places and actions, the walls, another source): `_2`, `_3` … then.
 */
export function respellSource(raw: string, taken: ReadonlySet<string>): string {
  let base = raw.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, NAME_MAX).replace(/_+$/g, '');
  if (!/^[a-z]/.test(base)) base = `source${base ? `_${base}` : ''}`.slice(0, NAME_MAX);
  let name = base;
  for (let n = 2; taken.has(name) || !MOVE_NAME.test(name); n++) name = `${base}_${n}`;
  return name;
}

/**
 * The hand-off on this picture: each marked source mapped from its canvas to the picture's pixels (a canvas of no size,
 * or an empty list: nothing), named by `respellSource` against `reserved`. A rectangle with no area, or one that is not
 * numbers, is left out. Every mark the settings accept is honoured (fix round 1, finding 8): the list stops only at the
 * settings' own cap per scene (MAX_MARKS_PER_SCENE), in OBS's order; each costs a few projections when the marks change.
 */
export function readMarks(m: StageMarkedSources | null, picture: { widthPx: number; heightPx: number }, reserved: ReadonlySet<string>): MarkedThing[] {
  if (!m || !Array.isArray(m.marked) || !(m.canvas?.w > 0) || !(m.canvas?.h > 0)) return [];
  const sx = picture.widthPx / m.canvas.w, sy = picture.heightPx / m.canvas.h, taken = new Set(reserved), out: MarkedThing[] = [];
  for (const s of m.marked) {
    if (out.length >= MAX_MARKS_PER_SCENE) break;
    const r = s?.rect;
    if (!r || ![r.x, r.y, r.w, r.h].every(Number.isFinite) || !(r.w > 0) || !(r.h > 0) || (s.mark !== 'obstacle' && s.mark !== 'perch') || typeof s.name !== 'string') continue;
    const name = respellSource(s.name, taken);
    taken.add(name);
    out.push({ name, mark: s.mark, rect: { x0: r.x * sx, x1: (r.x + r.w) * sx, y0: r.y * sy, y1: (r.y + r.h) * sy } });
  }
  return out;
}

const tanHalf = (f: StageFrame) => Math.tan((f.fovDeg * Math.PI) / 360);
/** The camera's distances to the body's near and far sides over a depth band (the extremes of every projection). */
const depthsOf = (f: StageFrame, band: readonly [number, number], r: number): number[] => band.flatMap((z) => [f.distance - z - r, f.distance - z + r]).filter((d) => d > 1e-6);
/** World x at camera distance d that projects to picture x `px` (the inverse of frame.ts `project`). */
export const worldX = (f: StageFrame, px: number, d: number): number => ((px - f.sizePx.widthPx / 2) / (f.sizePx.widthPx / 2)) * d * tanHalf(f) * (f.sizePx.widthPx / f.sizePx.heightPx);
/** World y at camera distance d that projects to picture y `py`. */
export const worldY = (f: StageFrame, py: number, d: number): number => f.cameraY + ((f.sizePx.heightPx / 2 - py) / (f.sizePx.heightPx / 2)) * d * tanHalf(f);
const screenY = (f: StageFrame, y: number, d: number): number => f.sizePx.heightPx / 2 - ((y - f.cameraY) / (d * tanHalf(f))) * (f.sizePx.heightPx / 2);

/**
 * Where across the body cannot stand without its drawn box overlapping the rectangle sideways, over the whole band: the
 * open interval of anchor x. (The box's right side passes the rectangle's left edge at some depth, and its left side is
 * short of the right edge.)
 */
export function xBlock(f: StageFrame, rect: PictureRect, band: readonly [number, number], r: number): [number, number] {
  const ds = depthsOf(f, band, r);
  return [Math.min(...ds.map((d) => worldX(f, rect.x0, d))) - r, Math.max(...ds.map((d) => worldX(f, rect.x1, d))) + r];
}

/** Does a body whose box runs from height y to y + h overlap the rectangle up and down, at some depth of the band? */
export function yOverlaps(f: StageFrame, rect: PictureRect, band: readonly [number, number], r: number, y: number, h: number): boolean {
  const ds = depthsOf(f, band, r);
  const top = Math.min(...ds.map((d) => screenY(f, y + h, d))), bottom = Math.max(...ds.map((d) => screenY(f, y, d)));
  return top < rect.y1 && bottom > rect.y0;
}

/** The lowest height the body's base clears the rectangle's top at, over the band (its whole box drawn above it). */
export function clearHeight(f: StageFrame, rect: PictureRect, band: readonly [number, number], r: number): number {
  return Math.max(...depthsOf(f, band, r).map((d) => worldY(f, rect.y0, d)));
}

/** The highest base a body `h` tall can have with its top still under the frame's ceiling, over the band. */
export function ceilingHeight(f: StageFrame, band: readonly [number, number], r: number, h: number): number {
  return Math.min(...depthsOf(f, band, r).map((d) => worldY(f, f.ceilingPx, d))) - h;
}

/** A rectangle's top edge at depth z, as a place to stand: its height and its run across (the anchor's own depth). */
export function topAt(f: StageFrame, rect: PictureRect, z: number): { y: number; x: [number, number] } {
  const d = f.distance - z;
  return { y: worldY(f, rect.y0, d), x: [worldX(f, rect.x0, d), worldX(f, rect.x1, d)] };
}

/** The intervals merged, sorted left to right. */
export function merge(spans: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const s = spans.map(([a, b]) => [a, b] as [number, number]).sort((p, q) => p[0] - q[0]), out: Array<[number, number]> = [];
  for (const [a, b] of s) { const last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}

/** The free stretches of the floor between blocked spans: each a region of its own, the walk's depth and taper kept. */
export function freeSegments(walk: RoamBounds, blocked: ReadonlyArray<readonly [number, number]>): RoamBounds[] {
  const out: RoamBounds[] = [];
  let from = walk.x[0];
  const seg = (a: number, b: number) => { if (b > a + 1e-6) out.push({ ...walk, x: [a, b] }); };
  for (const [a, b] of merge(blocked)) { if (b <= from) continue; if (a >= walk.x[1]) break; seg(from, Math.min(a, walk.x[1])); from = Math.max(from, b); }
  seg(from, walk.x[1]);
  return out;
}

/** The stretch holding x, else the nearest (null with none). */
export function segmentAt(segs: readonly RoamBounds[], x: number): RoamBounds | null {
  let best: RoamBounds | null = null, gap = Infinity;
  for (const s of segs) { const g = x < s.x[0] ? s.x[0] - x : x > s.x[1] ? x - s.x[1] : 0; if (g < gap) { gap = g; best = s; } }
  return best;
}
