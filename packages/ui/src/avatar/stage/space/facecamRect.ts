/**
 * The adjustable face-cam (F1; docs/world/SCENE_MANIFEST.md § The adjustable face-cam; its frozen
 * contract and rules W1-W3). The streamer's rectangle, in canvas pixels of their OBS canvas (origin top-left, +y down),
 * becomes the world's `adjustable: "facecamRect"` box and its `follows` perch, through the stage's own frame: the
 * rectangle is projected onto the stage plane (z = 0) where the feet meet the top, its depth stays the authored band.
 * Pure: a world in, a world out; the stage view swaps it in live (no reload). Nothing here names D3 or the face-cam
 * world: the box is found by its `adjustable` key, the perch by its `follows`.
 */
import type { WorldManifest, ManifestPerch } from '../../contracts/world.ts';
import type { BoxObstacle } from '../../contracts/obstacle.ts';
import type { BodyMetrics, StageFrame } from './frame.ts';

/** A rectangle in canvas pixels (origin top-left, +y down). */
export interface FacecamRect { x: number; y: number; w: number; h: number }
/** The streamer's OBS canvas, pixels. */
export interface CanvasPx { w: number; h: number }

/** The setting an adjustable box answers to (the world's `adjustable` value). */
const FACECAM_SETTING = 'facecamRect';
/** A point is on a top when its height is the top's to this much (metres; the world validator's ON_SURFACE_EPS). */
const ON_TOP_EPS = 1e-6;

type Vec3 = [number, number, number];
interface Screen { canvasPx: [number, number]; rectPx: { x: [number, number]; y: [number, number] } }
type AdjustableBox = BoxObstacle & { adjustable?: string; screen?: Screen };
type FollowingPerch = ManifestPerch & { follows?: string };
interface Spot { id: string; kind?: string; pos: Vec3; facing?: number }
type WorldWithSpots = WorldManifest & { spots?: Spot[] };

interface FacecamInputs {
  world: WorldManifest;
  /** The streamer's rectangle; null: the world's default box (its `screen.rectPx`, scaled to the canvas). */
  rect: FacecamRect | null;
  canvasPx: CanvasPx;
  frame: StageFrame;
  metresPerUnit: number;
  body: BodyMetrics;
}

type FacecamAdjust = { ok: true; world: WorldManifest; note: string } | { ok: false; reason: string };

/** The world's adjustable face-cam box (a box with a `screen`), or null when the world has none. */
export function adjustableFacecam(world: WorldManifest | null): AdjustableBox | null {
  const o = (world?.obstacles ?? []).find((q) => q.kind === 'box' && (q as AdjustableBox).adjustable === FACECAM_SETTING) as AdjustableBox | undefined;
  return o?.screen ? o : null;
}

/** The world's default rectangle on this canvas: its `screen.rectPx` scaled from `screen.canvasPx` (unrounded; W3 rounds at the daemon). */
export function defaultFacecamRect(box: AdjustableBox, canvasPx: CanvasPx): FacecamRect {
  const s = box.screen!, kx = canvasPx.w / s.canvasPx[0], ky = canvasPx.h / s.canvasPx[1];
  return { x: s.rectPx.x[0] * kx, y: s.rectPx.y[0] * ky, w: (s.rectPx.x[1] - s.rectPx.x[0]) * kx, h: (s.rectPx.y[1] - s.rectPx.y[0]) * ky };
}

const finiteRect = (r: FacecamRect) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0;
const onTop = (p: Vec3, q: { y: number; x: [number, number]; z: [number, number] }) =>
  Math.abs(p[1] - q.y) <= ON_TOP_EPS && p[0] >= q.x[0] && p[0] <= q.x[1] && p[2] >= q.z[0] && p[2] <= q.z[1];

/**
 * The world with its face-cam box and top rebuilt from the rectangle; null when the world has no adjustable box (the
 * setting is then only remembered). Refused (with the reason) when the rectangle gives no solid above the ground.
 */
export function adjustFacecam(i: FacecamInputs): FacecamAdjust | null {
  const box = adjustableFacecam(i.world);
  if (!box) return null;
  if (!(i.canvasPx.w > 0 && i.canvasPx.h > 0)) return { ok: false, reason: `the canvas ${i.canvasPx.w}x${i.canvasPx.h} is not a size` };
  const rect = i.rect ?? defaultFacecamRect(box, i.canvasPx);
  if (!finiteRect(rect)) return { ok: false, reason: 'the rectangle must be finite with a width and height above 0' };
  const f = i.frame, W = f.sizePx.widthPx, H = f.sizePx.heightPx, sx = W / i.canvasPx.w, sy = H / i.canvasPx.h;
  // On the stage, pixels (the canvas mapped onto the stage it shows), kept on the stage.
  const clampX = (v: number) => Math.min(W, Math.max(0, v)), clampY = (v: number) => Math.min(H, Math.max(0, v));
  const L = clampX(rect.x * sx), R = clampX((rect.x + rect.w) * sx), T = clampY(rect.y * sy), B = clampY((rect.y + rect.h) * sy);
  if (R - L <= 0 || B - T <= 0) return { ok: false, reason: 'the rectangle lies off the stage' };
  // The stage plane (z = 0): metres from the stage's centre across, from the ground line up (the world's origin is there).
  const ppm = f.pxPerUnit / i.metresPerUnit, groundRow = H - f.groundLinePx;
  const xm = (px: number) => (px - W / 2) / ppm, ym = (row: number) => (groundRow - row) / ppm;
  const standingPx = i.body.standingHeight * f.pxPerUnit;
  const footprintPx = (i.body.length ?? i.body.groundRadius * 2) * f.pxPerUnit;
  const top = ym(T);
  if (top <= 0) return { ok: false, reason: 'the rectangle lies wholly in the ground strip: no solid above the ground' };
  // W2: a gap under the box he cannot fit through is no gap: the box runs down under the ground, as deep as the
  // authored default does. A gap of his standing height or more leaves the box floating on its own bottom face.
  const authoredBottom = box.center[1] - box.size[1] / 2, sink = Math.max(0, -authoredBottom);
  const floating = groundRow - B >= standingPx;
  const bottom = floating ? ym(B) : Math.min(ym(B), -sink);
  const x0 = xm(L), x1 = xm(R);

  const world = structuredClone(i.world) as WorldWithSpots;
  const solid = world.obstacles!.find((o) => o.id === box.id) as AdjustableBox;
  solid.center = [(x0 + x1) / 2, (bottom + top) / 2, box.center[2]];
  solid.size = [x1 - x0, top - bottom, box.size[2]];
  // The streamer's frame is the frame: the stage the rectangle sits on is in the world.
  const half = (f.visible.width / 2) * i.metresPerUnit, high = groundRow / ppm;
  world.extent = { x: [Math.min(world.extent.x[0], -half), Math.max(world.extent.x[1], half)], yMax: Math.max(world.extent.yMax, high) };

  const perchAt = (world.perches ?? []).findIndex((p) => (p as FollowingPerch).follows === box.id);
  const before = perchAt >= 0 ? i.world.perches![perchAt]! : null;
  // The top holds him only with headroom under the stage's top and a footprint's width (a window ledge's rules).
  const headroom = T - f.ceilingPx >= standingPx, wide = R - L >= footprintPx;
  // W1: a side whose gap to the canvas edge is narrower than his footprint is a wall (he cannot land in it); else open.
  const side = (gapPx: number) => (gapPx < footprintPx ? 'wall' : 'drop') as 'wall' | 'drop';
  let perchNote = 'no following perch';
  if (before) {
    const spotsOn = (world.spots ?? []).filter((s) => onTop(s.pos, before));
    const spawnOn = onTop(world.spawn.pos, before);
    const across = (p: Vec3) => [(p[0] - before.x[0]) / (before.x[1] - before.x[0]), (p[2] - before.z[0]) / (before.z[1] - before.z[0])] as const;
    if (headroom && wide) {
      const p = world.perches![perchAt]!, pz = before.z;
      p.y = top; p.x = [x0, x1]; p.z = [pz[0], pz[1]];
      p.edges = { ...before.edges, xMin: side(L), xMax: side(W - R) };
      // What stands on the top rides it: the same fraction of the top across and in depth.
      const ride = (pos: Vec3): Vec3 => { const [u, v] = across(pos); return [x0 + u * (x1 - x0), top, pz[0] + v * (pz[1] - pz[0])]; };
      for (const s of spotsOn) s.pos = ride(s.pos);
      if (spawnOn) world.spawn.pos = ride(world.spawn.pos);
      perchNote = `top '${p.id}' y ${top.toFixed(3)} m, left ${p.edges.xMin}, right ${p.edges.xMax}`;
    } else {
      // No place to stand: the top goes, with the spots on it; a spawn there comes down to the ground (asleep there).
      world.perches!.splice(perchAt, 1);
      if (world.spots) world.spots = world.spots.filter((s) => !spotsOn.includes(s));
      if (spawnOn) {
        const [u] = across(world.spawn.pos);
        const leftRoom = x0 - -half, rightRoom = half - x1;
        const x = floating ? x0 + u * (x1 - x0) : leftRoom >= rightRoom ? (-half + x0) / 2 : (x1 + half) / 2;
        world.spawn.pos = [x, 0, world.spawn.pos[2]];
      }
      perchNote = `no top '${before.id}' (${!headroom ? 'no headroom under the stage top' : 'narrower than its footprint'})`;
    }
  }
  const r = (v: number) => Math.round(v);
  const note = `face-cam rectangle ${r(rect.x)},${r(rect.y)} ${r(rect.w)}x${r(rect.h)} on ${i.canvasPx.w}x${i.canvasPx.h}: box '${box.id}' x ${x0.toFixed(3)}..${x1.toFixed(3)} m, y ${bottom.toFixed(3)}..${top.toFixed(3)} m (${floating ? 'floating' : 'from under the ground'}); ${perchNote}`;
  return { ok: true, world, note };
}
