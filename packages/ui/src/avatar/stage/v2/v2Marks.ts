/**
 * The marked OBS sources as places and solids for a v2 body (slice C), pure: the
 * stage frame, the marked things on this picture (obsMarks.ts) and the body's box in, answers out. No engine, no
 * three.js: the stage (stageHost.ts) and the brain's door (v2Commands.ts) ask it.
 *
 * - An OBSTACLE is a solid: the drawn body never overlaps its rectangle. On the floor it cuts the walk into free
 *   stretches (`segments`), and the body keeps to the one it stands in; a place past it is reached through the air, over
 *   its top (`route`), or refused by its name.
 * - A PERCH is a top to stand on (`perchStand`): a named place and a scene thing that can be stood on. It is a solid
 *   too: never walked or flown through, only landed on from above.
 */
import type { SceneThing } from '@nakama/contracts/body';
import type { ManifestScale } from '@nakama/contracts/companion';
import type { RoamBounds } from '../../companion/behaviour.ts';
import type { StageFrame } from '../space/frame.ts';
import { ceilingHeight, clearHeight, freeSegments, segmentAt, topAt, xBlock, yOverlaps, type MarkedThing, type PictureRect } from './obsMarks.ts';
import { thirdOf } from '../moves/moveWhere.ts';
import { depthRadius } from '../../companion/v2/depth.ts';

const words = (name: string) => name.replace(/_/g, ' ');

/**
 * The body as the marks need it: how far its drawn body reaches around its anchor on the floor (`r`) and in the air with
 * its wings spread (`rAir`), its height with a flier's lift on top (`h`), and whether it flies.
 */
interface MarksBody {
  r: number; rAir: number; h: number; flies: boolean;
  /** How high it jumps on to a top, metres as drawn (a ground body's package jump, leap.ts); 0 or absent: it does not. */
  leap?: number;
}
/**
 * How far the drawn body reaches around its anchor in the air, as a share of its longest side (the manifest's length or
 * width). Measured on the D3 dragon (length 1 m) over two minutes of its tour, every bone every frame: 0.55 m on the
 * floor, 0.79 m in the hover with its wings spread; the skin reaches a little past the bones.
 */
export const AIR_REACH_SHARE = 0.85;
/**
 * The marks' body for a companion of this size (metres) at depth scale k, `lift` its highest flight lift. On the floor
 * a solid keeps the same clearance the walls keep (v2Frame.ts `v2Metrics`: a whole body length around the anchor): the
 * leash's stop runs past a region's edge (a run by about a third of a metre: the fox's sprint was drawn 24 px into
 * a box with less), so a stretch between solids is a region the life can keep to.
 */
export function marksBody(scale: ManifestScale, k: number, lift: number, flies: boolean, leap = 0): MarksBody {
  const r = depthRadius(scale);
  return { r, rAir: Math.max(r, AIR_REACH_SHARE * Math.max(scale.length, scale.width)), h: scale.height * k + lift, flies, ...(!flies && leap > 0 ? { leap: leap * k } : {}) };
}
/** How far (metres) above a top it crosses, so it is drawn clear of the edge and not on it. */
export const CLEAR_MARGIN_M = 0.03;
/** A perch's stand keeps this share of the top's run off each end (it sits on it, not on its edge). */
const PERCH_END_SHARE = 0.15;
/** The half depth a perch's region keeps around its stand, metres (the life's steps on a top wander a little). */
const PERCH_DEPTH_M = 0.04;
/**
 * How far the drawn body reaches around its anchor on the floor, as a share of the floor clearance (a body length):
 * measured 0.55 m of bone on the 1 m D3 dragon (fix round 2). The stretches keep the whole length; the drawn check keeps
 * this, so a leash's stop that runs a little past a stretch's edge is not a body drawn in a solid.
 */
const FLOOR_REACH_SHARE = 0.6;
/** A clear spot is looked for this often along the floor, metres. */
const CLEAR_SCAN_M = 0.02;
/**
 * A landing is kept this far inside each end of the room it comes down in (halved on a stretch narrower than two), metres:
 * twice the smallest inset that held when a flight's brake ran 5.6 cm past an aim on a solid's exact edge (marksRound1 finding 2).
 */
export const LAND_EDGE_INSET_M = 0.10;
/** A top the body stands on (or comes down on) is not in its way within this much of its height, metres. */
const ON_TOP_M = 0.02;
const UP_M = 1e-3;

/**
 * A marked perch is the face cam when it covers this share of the face cam's box or more.
 * A streamer's `Camera` source is the face cam's own input, uncropped below and run past the canvas: its union
 * with the face cam's box is 0.09 at a 4K input, so `sameBox` (v2Picture.ts) missed it and the face cam stood as a
 * second solid over the camera's column ("the facecam is in the way up there").
 */
const CAM_COVER_SHARE = 0.5;
/** A marked perch that covers CAM_COVER_SHARE of the face cam's box is the face cam; an obstacle or a zone never is. */
export function coversCam(t: Pick<MarkedThing, 'mark' | 'rect' | 'zone'>, cam: PictureRect): boolean {
  if (t.zone || t.mark !== 'perch') return false;
  const w = Math.min(t.rect.x1, cam.x1) - Math.max(t.rect.x0, cam.x0), h = Math.min(t.rect.y1, cam.y1) - Math.max(t.rect.y0, cam.y0);
  const area = (cam.x1 - cam.x0) * (cam.y1 - cam.y0);
  return w > 0 && h > 0 && area > 0 && (w * h) / area >= CAM_COVER_SHARE;
}
/**
 * The marked things as the picture shows them: each rect cut to the picture (the part of a source past the canvas is
 * not on it, and a top run off the canvas has no stand there), one gone wholly off it dropped; and the face cam's zone
 * dropped when a marked perch covers it (that source IS the face cam: its top is the face cam's top).
 */
function onPicture(things: readonly MarkedThing[], size: { widthPx: number; heightPx: number }): MarkedThing[] {
  const cut = (r: PictureRect): PictureRect => ({ x0: Math.max(0, r.x0), y0: Math.max(0, r.y0), x1: Math.min(size.widthPx, r.x1), y1: Math.min(size.heightPx, r.y1) });
  const shown = things.map((t) => ({ ...t, rect: cut(t.rect) })).filter((t) => t.rect.x1 > t.rect.x0 && t.rect.y1 > t.rect.y0);
  return shown.filter((t) => !t.zone || !shown.some((p) => coversCam(p, t.rect)));
}

/** Where a body ends up: on the floor at x, or on a perch's top. */
export type MarksRoute =
  | { kind: 'walk'; x: number; z: number }
  | { kind: 'fly'; x: number; z: number; cruise: number; land: number; leap?: { from: number; to: number } }
  | { kind: 'refused'; reason: string };

export class MarkedFloor {
  readonly band: [number, number];
  /** Each solid's span of the floor (its name and the anchor x the body cannot stand at), left to right. */
  readonly blocked: ReadonlyArray<{ name: string; span: [number, number] }>;
  readonly segments: readonly RoamBounds[];
  /** The marked things as the picture shows them (`onPicture`). */
  readonly things: readonly MarkedThing[];

  /** `walk`: the walk region the frame (and the OBS scene's part) leaves; `full`: the picture's own floor, for the names. */
  constructor(readonly frame: StageFrame, readonly walk: RoamBounds, things: readonly MarkedThing[], readonly body: MarksBody) {
    this.things = onPicture(things, frame.sizePx);
    this.band = [walk.z[0], walk.z[1]];
    this.blocked = this.things
      .filter((t) => yOverlaps(frame, t.rect, this.band, body.r, 0, body.h))
      .map((t) => ({ name: t.name, span: xBlock(frame, t.rect, this.band, body.r) }))
      .sort((a, b) => a.span[0] - b.span[0]);
    this.segments = freeSegments(walk, this.blocked.map((b) => b.span));
  }

  get perches(): MarkedThing[] { return this.things.filter((t) => t.mark === 'perch'); }
  /**
   * The solid that leaves no floor at all (fix round 1, finding 3): with no free stretch, the first solid across the
   * walk, by name; null while some floor is free. Nowhere to walk is never free movement: the floor moves are refused.
   */
  get coveredBy(): string | null { return this.segments.length ? null : this.blocked[0]?.name ?? null; }
  /**
   * The height a flier holds at over (x, z) with its spread wings drawn clear above every marked thing over that column
   * (its own height when none is), null when the sky is too low for it.
   */
  holdAbove(x: number, z: number, y = 0): number | null {
    const band: [number, number] = [z, z], r = this.body.rAir;
    let h = y;
    for (const t of this.things) { const s = xBlock(this.frame, t.rect, band, r); if (s[0] < x && x < s[1]) h = Math.max(h, clearHeight(this.frame, t.rect, band, r) + CLEAR_MARGIN_M); }
    return h > ceilingHeight(this.frame, band, r, this.body.h) ? null : h;
  }
  /**
   * The solid the drawn body overlaps at (x, z) with its base at height y, by name; null when the spot is clear (fix
   * round 2). On the floor the body reaches FLOOR_REACH_SHARE of its clearance, in the air its spread wings (`rAir`). A
   * perch whose top it stands on, or comes down on from above, is not in its way.
   */
  blockedAt(x: number, z: number, y: number): string | null {
    const air = y > UP_M, r = air ? this.body.rAir : FLOOR_REACH_SHARE * this.body.r, band: [number, number] = [z, z];
    for (const t of this.things) {
      const s = xBlock(this.frame, t.rect, band, r);
      if (!(s[0] < x && x < s[1])) continue;
      if (t.mark === 'perch' && y >= topAt(this.frame, t.rect, z).y - ON_TOP_M) continue;
      if (yOverlaps(this.frame, t.rect, band, r, y, this.body.h)) return t.name;
    }
    return null;
  }
  /**
   * The nearest spot to (x, z) where the drawn body is clear of every marked solid (fix round 2): on a free stretch of
   * the floor, at the height it is at, or (a flier) held above what is under it, nearest first along the walk. Null
   * when no such spot is left (a solid over the whole picture, a strip with no sky above it for a flier, a covered floor
   * for a body that does not fly).
   */
  clearSpot(x: number, z: number, y: number): { x: number; z: number; y: number } | null {
    const [lo, hi] = this.walk.x, zz = Math.min(this.band[1], Math.max(this.band[0], z));
    const onFloor = (at: number) => this.segments.some((g) => at >= g.x[0] && at <= g.x[1]);
    for (let d = 0; d <= hi - lo + CLEAR_SCAN_M; d += CLEAR_SCAN_M) {
      for (const at of d ? [x - d, x + d] : [x]) {
        if (at < lo || at > hi) continue;
        if (y > UP_M ? this.body.flies && this.blockedAt(at, zz, y) === null : onFloor(at) && this.blockedAt(at, zz, 0) === null) return { x: at, z: zz, y: y > UP_M ? y : 0 };
        if (!this.body.flies) continue;
        const h = this.holdAbove(at, zz, Math.max(y, CLEAR_MARGIN_M));
        if (h !== null && h > UP_M && this.blockedAt(at, zz, h) === null) return { x: at, z: zz, y: h };
      }
    }
    return null;
  }

  /** The free stretch holding x (else the nearest one; null when the solids leave none). */
  segmentAt(x: number): RoamBounds | null { return segmentAt(this.segments, x); }
  /** The first solid between two points of the floor (its name), null when the way is clear. */
  between(x0: number, x1: number): string | null {
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1);
    return (x1 >= x0 ? this.blocked : [...this.blocked].reverse()).find((b) => b.span[1] > lo && b.span[0] < hi)?.name ?? null;
  }
  /** A depth inside the floor's band (the strip it walks and lands on). */
  private inBand(z: number): number { return Math.min(this.band[1], Math.max(this.band[0], z)); }
  /** The nearest point to x the body can stand at on the floor (x itself when it is free). */
  freeNear(x: number): number {
    const s = this.segmentAt(x);
    return s ? Math.min(s.x[1], Math.max(s.x[0], x)) : x;
  }

  /**
   * The nearest point to x a flier can come down on: on free floor, with its spread wings clear of every floor solid
   * beside it (the air reach, `rAir`), kept LAND_EDGE_INSET_M inside the room's ends; x's own free point when no such room
   * is left (the route then says what is in the way).
   */
  landNear(x: number): number {
    const free = this.freeNear(x), seg = this.segmentAt(free);
    if (!seg) return free;
    const room = freeSegments(seg, this.blocked.map((b) => xBlock(this.frame, this.things.find((t) => t.name === b.name)!.rect, this.band, this.body.rAir)));
    const s = segmentAt(room, free);
    if (!s) return free;
    const m = Math.min(LAND_EDGE_INSET_M, (s.x[1] - s.x[0]) / 2);
    return Math.min(s.x[1] - m, Math.max(s.x[0] + m, free));
  }

  /** Where it stands on a perch at depth z: the middle of the top's run (inside the walls), and the top's height. */
  perchStand(t: MarkedThing, z: number): { x: number; z: number; y: number; run: [number, number] } | null {
    const top = topAt(this.frame, t.rect, z), inset = (top.x[1] - top.x[0]) * PERCH_END_SHARE;
    const lo = Math.max(top.x[0] + inset, this.walk.x[0]), hi = Math.min(top.x[1] - inset, this.walk.x[1]);
    if (!(hi >= lo) || !(top.y > 0)) return null;
    return { x: (lo + hi) / 2, z, y: top.y, run: [lo, hi] };
  }
  /** The region a body standing on this perch keeps to (its life's steps stay on the top). */
  perchRegion(t: MarkedThing, z: number): RoamBounds | null {
    const s = this.perchStand(t, z);
    if (!s) return null;
    return { x: s.run, z: [Math.max(this.walk.z[0], z - PERCH_DEPTH_M), Math.min(this.walk.z[1], z + PERCH_DEPTH_M)] };
  }
  /** The perch the body stands on (its height is that top's, its x over its run), null on the floor or in the air. */
  perchUnder(x: number, z: number, y: number): MarkedThing | null {
    if (!(y > 1e-3)) return null;
    return this.perches.find((t) => { const s = this.perchStand(t, z); return !!s && Math.abs(s.y - y) < 0.02 && x >= s.run[0] - 1e-3 && x <= s.run[1] + 1e-3; }) ?? null;
  }

  /**
   * The way from where it is to a point (the floor, or a top at `land`): a walk when it is on the floor and no solid is
   * between; else through the air: straight up, across above every marked thing it passes (the top it leaves and the one
   * it lands on too: it comes down on to a top from above), and straight down. Refused by the solid's name for a body
   * that does not fly, a sky too low to clear them, or a thing over the column it would climb or sink through. `skip`:
   * the tops it leaves and lands on (their own columns are where it stands).
   */
  route(from: { x: number; z: number; y: number }, to: { x: number; z: number; land: number }, skip: readonly string[] = []): MarksRoute {
    const floor = from.y <= 1e-3 && to.land <= 1e-3, inWay = floor ? this.between(from.x, to.x) : null;
    if (floor && !inWay) return { kind: 'walk', x: to.x, z: to.z };
    if (!this.body.flies && !floor && (this.body.leap ?? 0) > 0) return this.leapWay(from, to, skip);
    if (!this.body.flies) return { kind: 'refused', reason: `the ${words(inWay ?? skip[0] ?? 'way')} is in the way, and it does not fly` };
    // Its depths are the floor's (`this.band`, as `landNear` and `freeNear` read them). A
    // flier's depth drifts off the strip in the air (2e-6 to 2e-5 m measured), and on its own band the face cam's
    // wing-clear edge `landNear` lands on came back inside the face cam's column: "in the way up there", refused.
    const fz = this.inBand(from.z), tz = this.inBand(to.z), band: [number, number] = [Math.min(fz, tz), Math.max(fz, tz)], r = this.body.rAir;
    const lo = Math.min(from.x, to.x), hi = Math.max(from.x, to.x);
    let cruise = Math.max(from.y, to.land), over: string | null = null;
    for (const t of this.things) {
      const s = xBlock(this.frame, t.rect, band, r);
      if (s[1] > lo && s[0] < hi) { cruise = Math.max(cruise, clearHeight(this.frame, t.rect, band, r) + CLEAR_MARGIN_M); over ??= t.name; }
    }
    if (cruise > ceilingHeight(this.frame, band, r, this.body.h)) return { kind: 'refused', reason: `there is no room above the ${words(over ?? skip[0] ?? 'way')} to fly over it` };
    for (const t of this.things) {
      if (skip.includes(t.name)) continue;
      const s = xBlock(this.frame, t.rect, band, r);
      for (const [x, y] of [[from.x, from.y], [to.x, to.land]] as const) {
        if (s[0] < x && x < s[1] && yOverlaps(this.frame, t.rect, band, r, y, cruise - y + this.body.h)) return { kind: 'refused', reason: `the ${words(t.name)} is in the way up there` };
      }
    }
    return { kind: 'fly', x: to.x, z: to.z, cruise, land: to.land };
  }

  /**
   * A ground body's way on to a top or off it, by its jump (leap.ts): never over a solid on the floor. Up, it walks the
   * floor to the side of the top's solid nearest it (or under a top that does not reach the floor), turns and jumps on
   * to the stand; down, it walks along the top to the end nearest where it goes, jumps off beside the solid and walks on.
   * Refused by name: a top higher than its jump, or a solid on the floor between it and where it takes off or goes on to.
   */
  private leapWay(from: { x: number; z: number; y: number }, to: { x: number; z: number; land: number }, skip: readonly string[]): MarksRoute {
    const no = (reason: string): MarksRoute => ({ kind: 'refused', reason });
    const reach = this.body.leap ?? 0, z = to.z;
    const onTop = from.y > UP_M ? this.perchUnder(from.x, from.z, from.y) : null, onRun = onTop ? this.perchStand(onTop, from.z)?.run ?? null : null;
    const target = to.land > UP_M ? this.perchUnder(to.x, z, to.land) ?? this.perches.find((t) => skip.includes(t.name)) ?? null : null;
    if (to.land - from.y > reach + 1e-6) return no(`the top of the ${words(target?.name ?? 'way')} is too high for it to jump on to`);
    const clampTo = (x: number, run: readonly [number, number] | null) => (run ? Math.min(run[1], Math.max(run[0], x)) : x);
    const span = (name: string | undefined) => this.blocked.find((b) => b.name === name)?.span ?? null;
    // Where it takes off: along the top it stands on toward the landing; on the floor, beside the target's solid.
    let off: number;
    if (onTop) off = clampTo(to.x, onRun);
    else {
      const s = span(target?.name);
      off = !s ? this.freeNear(to.x) : from.x <= s[0] ? s[0] : from.x >= s[1] ? s[1] : from.x - s[0] <= s[1] - from.x ? s[0] : s[1];
      const inWay = this.between(from.x, off);
      if (inWay) return no(`the ${words(inWay)} is in the way, and it does not fly`);
    }
    // Where it touches down: on the target's top, the end of its run nearest the take-off (it walks on to the stand); on
    // the floor, the free floor nearest the take-off.
    const run = target ? this.perchStand(target, z)?.run ?? null : null;
    const touch = to.land > UP_M ? clampTo(off, run) : this.freeNear(off);
    if (to.land <= UP_M) { const inWay = this.between(touch, to.x); if (inWay) return no(`the ${words(inWay)} is in the way, and it does not fly`); }
    return { kind: 'fly', x: to.x, z, cruise: Math.max(from.y, to.land), land: to.land, leap: { from: off, to: touch } };
  }

  /**
   * The marked things for the brain's scene list: an obstacle to go around, a perch to stand on, and where each sits.
   * A no-movement zone (v2Picture.ts) is no OBS source: the door names it itself. The words fit the daemon's cap on a description (80 characters, `BODY_TEXT_MAX_CHARS`): what it does with it first.
   */
  scene(): SceneThing[] {
    const { widthPx: W, heightPx: H } = this.frame.sizePx;
    return this.things.filter((t) => !t.zone).map((t) => {
      const across = thirdOf((t.rect.x0 + t.rect.x1) / 2, [0, W]), cy = (t.rect.y0 + t.rect.y1) / 2 / H, down = cy < 1 / 3 ? 'top' : cy < 2 / 3 ? 'middle' : 'bottom';
      const where = `${across} third, ${down}`;
      return t.mark === 'perch'
        ? { name: t.name, kind: 'perch' as const, lands: true, is: `an OBS source ${this.body.flies ? 'it can fly up to and sit on top of' : (this.body.leap ?? 0) > 0 ? 'it can jump up on to and sit on top of' : 'it can stand on, out of its reach'} (${where})` }
        : { name: t.name, kind: 'obstacle' as const, lands: false, is: `an OBS source it goes around, never over (${where})` };
    });
  }
}
