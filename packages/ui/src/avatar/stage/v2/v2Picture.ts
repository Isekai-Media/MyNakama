/**
 * THE PLACES OF THE PICTURE for a v2 body (the frozen contract
 * `@nakama/contracts/places`), pure: the stage frame, the body's box, the face cam's live box and the no-movement zones
 * in, targets out. No engine, no three.js: the brain's door (v2Commands.ts) asks it.
 *
 * - The AIR PLACES are worked out live from the frame's air box (`flight.bounds`): high at the left wall, the middle and
 *   the right wall, and the middle of the picture. A place is arrived at when the screen's own words (screenRegion.ts)
 *   say so; a picture too short for it to be there is refused with why, never faked.
 * - The FACE-CAM PLACES come from the face cam's live box on the picture (the streamer's rectangle, else the world's
 *   default box): its top (a perch of the marked floor), just over it, and the floor on its open side.
 * - A SPOT (`across`, `up`, fractions of the picture) is clamped into the air box or on to the floor, bent out of every
 *   no-movement zone, and answered with where it really went.
 * - The NO-MOVEMENT ZONES (`NO_MOVE_ZONES`) are solids of the marked floor (v2Marks.ts): never walked or flown through,
 *   never stopped in. A drawn zone is one more entry of the list, never a rework here.
 */
import { NO_MOVE_ZONES, type NoMoveZone, type PictureSpot, type SpotBend } from '@nakama/contracts/places';
import type { WorldManifest } from '../../contracts/world.ts';
import { project, type StageFrame, type SweptBody } from '../space/frame.ts';
import { adjustableFacecam, defaultFacecamRect, type CanvasPx, type FacecamRect } from '../space/facecamRect.ts';
import { worldX, worldY, type MarkedThing, type PictureRect } from './obsMarks.ts';
import { CLEAR_MARGIN_M } from './v2Marks.ts';
import { screenRegion, type Across, type Up } from '../space/screenRegion.ts';

/** The body as the picture needs it: its radius around the anchor and its height, metres as drawn. */
export interface PictureBody {
  r: number; h: number;
  /** Its reach in the air with its wings spread (v2Marks.ts AIR_REACH_SHARE); absent: `r`. */
  rAir?: number;
  /** Its highest flight lift (the hover clip draws it this far above its base); absent: 0. */
  lift?: number;
}
/** A point of the stage (metres, the anchor at the body's base). */
export interface StagePoint { x: number; y: number; z: number }
/** Where a picture place puts the body: on the floor, or held in the air at a height. */
export type PictureTarget = { ok: true; at: StagePoint; air: boolean } | { ok: false; reason: string };

/** The air places, and what the screen's words must say for each (null: that axis is not judged). */
export const AIR_WANTS: Readonly<Record<'top_left' | 'top' | 'top_right' | 'middle', { across: Across; up: Up | null }>> = {
  top_left: { across: 'left', up: 'top' },
  top: { across: 'centre', up: 'top' },
  top_right: { across: 'right', up: 'top' },
  middle: { across: 'centre', up: null },
};
export type AirPlace = keyof typeof AIR_WANTS;
/** A body this close to a zone's edge (pixels) is drawn clear of it, not on it. */
const ZONE_MARGIN_PX = 4;
/** Just over the face cam: this much air (metres) between its top and the body's base. */
const ABOVE_GAP_M = 0.05;
const UP_M = 1e-3;
/** A length under this (metres) counts as none: the float slack of the projections. */
const EPS_M = 1e-6;
/** Two boxes are one when their overlap is at least this share of their union (`sameBox`). */
const SAME_BOX_SHARE = 0.5;
const words = (n: string) => n.replace(/_/g, ' ');
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const swept = (p: StagePoint, b: PictureBody): SweptBody => ({ x: p.x, z: p.z, r: b.r, yMin: p.y, yMax: p.y + b.h });

/** The picture spot a stage point's base projects to (fractions; up from the bottom). */
export function spotOf(f: StageFrame, p: StagePoint): PictureSpot {
  const s = project(f, p);
  return { across: s.x / f.sizePx.widthPx, up: 1 - s.y / f.sizePx.heightPx };
}
/** The stage point at depth z whose base projects to a picture spot (the inverse of `spotOf`). */
export function pointAt(f: StageFrame, spot: PictureSpot, z: number): StagePoint {
  const d = f.distance - z, W = f.sizePx.widthPx, H = f.sizePx.heightPx;
  return { x: worldX(f, spot.across * W, d), y: worldY(f, (1 - spot.up) * H, d), z };
}
/** The screen's words for a body standing at a point (the one region function the state line reads). */
export const regionAt = (f: StageFrame, p: StagePoint, b: PictureBody) => screenRegion(f, swept(p, b));

/** The face cam's live box on this picture: the streamer's rectangle when told, else the world's default box; null with neither. */
export function facecamPicture(told: { rect: FacecamRect | null; canvasPx: CanvasPx } | null, world: WorldManifest | null, picture: { widthPx: number; heightPx: number }): PictureRect | null {
  const toldCanvas = told && told.canvasPx.w > 0 && told.canvasPx.h > 0 ? told.canvasPx : null, box = adjustableFacecam(world);
  const canvas: CanvasPx | null = toldCanvas ?? (box?.screen ? { w: box.screen.canvasPx[0], h: box.screen.canvasPx[1] } : null);
  const rect: FacecamRect | null = told?.rect && toldCanvas ? told.rect : box && canvas ? defaultFacecamRect(box, canvas) : null;
  if (!rect || !canvas || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || !(rect.w > 0) || !(rect.h > 0)) return null;
  const sx = picture.widthPx / canvas.w, sy = picture.heightPx / canvas.h;
  return { x0: rect.x * sx, x1: (rect.x + rect.w) * sx, y0: rect.y * sy, y1: (rect.y + rect.h) * sy };
}

/** A zone's rectangle on this picture: the live box it follows (null: that box is not on this picture), or its own drawn shape (a circle by its bounding box). */
function zoneRect(z: NoMoveZone, facecam: PictureRect | null, picture: { widthPx: number; heightPx: number }): PictureRect | null {
  if (z.from === 'follows') return z.box === 'facecam' ? facecam : null;
  const W = picture.widthPx, H = picture.heightPx, a = z.area;
  if (a.shape === 'box') return { x0: a.x * W, x1: (a.x + a.w) * W, y0: (1 - (a.y + a.h)) * H, y1: (1 - a.y) * H };
  const r = a.r * W;
  return { x0: a.across * W - r, x1: a.across * W + r, y0: (1 - a.up) * H - r, y1: (1 - a.up) * H + r };
}

/**
 * The no-movement zones on this picture as solids of the marked floor: each zone by its own id. The face cam's is a
 * perch (its top can be sat on, from above); a drawn zone is an obstacle. `zones` defaults to the contract's list.
 */
export function zoneThings(facecam: PictureRect | null, picture: { widthPx: number; heightPx: number }, zones: readonly NoMoveZone[] = NO_MOVE_ZONES): MarkedThing[] {
  const out: MarkedThing[] = [];
  for (const z of zones) {
    const rect = zoneRect(z, facecam, picture);
    if (rect && rect.x1 > rect.x0 && rect.y1 > rect.y0) out.push({ name: z.id, mark: z.from === 'follows' ? 'perch' : 'obstacle', rect, zone: true });
  }
  return out;
}

/**
 * Two rectangles are one box when they overlap by half their union or more: an OBS source the streamer marked on the
 * face cam's own box IS the face cam (its zone is not counted twice; its top is the face cam's top).
 */
export function sameBox(a: PictureRect, b: PictureRect): boolean {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (!(w > 0 && h > 0)) return false;
  const area = (r: PictureRect) => (r.x1 - r.x0) * (r.y1 - r.y0), both = w * h;
  return both / (area(a) + area(b) - both) >= SAME_BOX_SHARE;
}

/** The drawn body's box on the picture at a point (pixels). */
function drawnBox(f: StageFrame, p: StagePoint, b: PictureBody): PictureRect {
  const pts = [-b.r, b.r].flatMap((dz) => [-b.r, b.r].flatMap((dx) => [p.y, p.y + b.h].map((y) => project(f, { x: p.x + dx, y, z: p.z + dz }))));
  return { x0: Math.min(...pts.map((q) => q.x)), x1: Math.max(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), y1: Math.max(...pts.map((q) => q.y)) };
}
const overlaps = (a: PictureRect, b: PictureRect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
/** The zone the drawn body overlaps at a point (its id), null when it is clear of every zone. */
export function zoneAt(f: StageFrame, p: StagePoint, b: PictureBody, zones: readonly MarkedThing[]): string | null {
  const box = drawnBox(f, p, b);
  return zones.find((z) => overlaps(box, z.rect))?.name ?? null;
}

/**
 * The air box at the body's depth: the frame's flight bounds when it has them (a v1 frame), else worked out from the
 * picture itself (a v2 frame carries none, v2Frame.ts): the anchors at that depth whose drawn body, its wings spread,
 * stays inside the picture's sides and under its ceiling. Null with no floor band to stand it in, or no room above.
 */
export function airBox(f: StageFrame, z: number, b: PictureBody): { x: [number, number]; y: [number, number]; z: number } | null {
  const fb = f.flight?.bounds;
  if (fb) return fb.y[1] > UP_M ? { x: fb.x, y: [Math.max(fb.y[0], 0), fb.y[1]], z: clamp(z, fb.z[0], fb.z[1]) } : null;
  if (!f.walk) return null;
  // Judged at the nearer of where it is and where it goes (the planner judges the whole band it crosses).
  const zz = clamp(z, f.walk.z[0], f.walk.z[1]), r = Math.max(b.r, b.rAir ?? 0), near = f.distance - Math.max(z, zz) - r;
  if (!(near > EPS_M)) return null;
  const x0 = worldX(f, 0, near) + r, x1 = worldX(f, f.sizePx.widthPx, near) - r, hi = worldY(f, f.ceilingPx, near) - b.h - (b.lift ?? 0) - CLEAR_MARGIN_M; // a margin under the ceiling, as the planner keeps over a top
  return x1 > x0 && hi > UP_M ? { x: [x0, x1], y: [0, hi], z: zz } : null;
}

/**
 * An air place, worked out from the air box now: its height the box's top (the middle: the picture's middle, clamped
 * in), across the box's left wall, middle or right wall. Refused with why when the body does not fly, the stage has no
 * air, the point sits in a no-movement zone, or the screen's words would not say the place there (a short picture).
 */
export function airPlace(f: StageFrame, name: AirPlace, b: PictureBody, z: number, flies: boolean, zones: readonly MarkedThing[]): PictureTarget {
  if (!flies) return { ok: false, reason: 'this body does not fly' };
  const box = airBox(f, z, b);
  if (!box) return { ok: false, reason: 'this stage has no air to fly in' };
  const mid = pointAt(f, { across: 0.5, up: 0.5 }, box.z);
  const x = name === 'top_left' ? box.x[0] : name === 'top_right' ? box.x[1] : (box.x[0] + box.x[1]) / 2;
  const y = name === 'middle' ? clamp(mid.y - b.h / 2, box.y[0], box.y[1]) : box.y[1];
  const at = { x, y, z: box.z }, want = AIR_WANTS[name], region = regionAt(f, at, b);
  if (region.view !== 'in_view' || region.across !== want.across || (want.up && region.up !== want.up)) return { ok: false, reason: `the picture is too small for it to be ${name === 'middle' ? 'in the middle of it' : `high at the ${name === 'top' ? 'middle' : want.across}`} (it would be ${region.words})` };
  const hit = zoneAt(f, at, b, zones);
  if (hit) return { ok: false, reason: `the ${words(hit)} is there (a no-movement zone)` };
  return { ok: true, at, air: y > UP_M };
}

/** Just over the face cam: its middle across, its top plus a small gap, inside the air box. */
export function aboveFacecam(f: StageFrame, cam: PictureRect | null, b: PictureBody, z: number, flies: boolean): PictureTarget {
  if (!cam) return { ok: false, reason: 'there is no face cam on this picture' };
  if (!flies) return { ok: false, reason: 'this body does not fly' };
  const box = airBox(f, z, b);
  if (!box) return { ok: false, reason: 'this stage has no air to fly in' };
  const d = f.distance - box.z, x = worldX(f, (cam.x0 + cam.x1) / 2, d), y = worldY(f, cam.y0 - ZONE_MARGIN_PX, d) + ABOVE_GAP_M;
  if (y > box.y[1] + EPS_M) return { ok: false, reason: 'there is no room above the face cam to hover in' };
  return { ok: true, at: { x: clamp(x, box.x[0], box.x[1]), y: Math.max(y, box.y[0]), z: box.z }, air: true };
}

/** Clear of every zone: the spot itself, else the nearest of the four points just outside the zone it is in (each kept in bounds). */
function bend(f: StageFrame, p: StagePoint, b: PictureBody, zones: readonly MarkedThing[], keep: (q: StagePoint) => StagePoint | null): StagePoint | null {
  const hit = zones.find((z) => overlaps(drawnBox(f, p, b), z.rect));
  if (!hit) return p;
  const box = drawnBox(f, p, b), base = project(f, p), d = f.distance - p.z, H = f.sizePx.heightPx;
  const halfW = (box.x1 - box.x0) / 2, tall = box.y1 - box.y0, m = ZONE_MARGIN_PX;
  const px = [hit.rect.x0 - halfW - m, hit.rect.x1 + halfW + m].map((sx) => ({ ...p, x: worldX(f, sx, d) }));
  const py = [hit.rect.y0 - m, Math.min(H, hit.rect.y1 + tall + m)].map((sy) => ({ ...p, y: worldY(f, sy, d) }));
  const cands = [...px, ...py].map(keep).filter((q): q is StagePoint => !!q && !zoneAt(f, q, b, zones));
  if (!cands.length) return null;
  const far = (q: StagePoint) => { const s = project(f, q); return Math.hypot(s.x - base.x, s.y - base.y); };
  return cands.sort((a, c) => far(a) - far(c))[0]!;
}

/** Where a spot put the body, and how it was changed; refused (`SPOT_NO_ROOM`'s caller words) when nothing holds it. */
type SpotTarget = { ok: true; at: StagePoint; air: boolean; bend: SpotBend } | { ok: false };
/**
 * A spot of the picture for this body (where its middle is drawn): a flier is clamped into the air box (a spot at the floor stays on the floor),
 * a walker on to the floor under it; then bent out of every no-movement zone. `walk`: the floor's x range and depth now.
 */
export function placeSpot(f: StageFrame, spot: PictureSpot, b: PictureBody, z: number, flies: boolean, walk: { x: [number, number]; z: number } | null, zones: readonly MarkedThing[]): SpotTarget {
  const air = flies ? airBox(f, z, b) : null;
  if (!air && !walk) return { ok: false };
  // The spot is where its middle is drawn (the point the screen's words judge): its base is half its height under it.
  const depth = air ? air.z : walk!.z, mid = pointAt(f, spot, depth), asked = { ...mid, y: mid.y - b.h / 2 };
  const onFloor = (q: StagePoint): StagePoint | null => (walk ? { x: clamp(q.x, walk.x[0], walk.x[1]), y: 0, z: walk.z } : null);
  const inAir = (q: StagePoint): StagePoint | null => (air ? { x: clamp(q.x, air.x[0], air.x[1]), y: clamp(q.y, air.y[0], air.y[1]), z: air.z } : null);
  const keep = (q: StagePoint) => (air && q.y > UP_M + air.y[0] ? inAir(q) : onFloor(q) ?? inAir(q));
  const first = keep(asked)!;
  const moved = (q: StagePoint) => Math.hypot(...(['x', 'y'] as const).map((k) => { const s = project(f, q), t = project(f, asked); return k === 'x' ? s.x - t.x : s.y - t.y; })) > 1;
  const clear = bend(f, first, b, zones, keep);
  if (!clear) return { ok: false };
  const how: SpotBend = clear !== first ? 'around_zone' : moved(first) ? 'clamped' : 'none';
  return { ok: true, at: clear, air: clear.y > UP_M, bend: how };
}

