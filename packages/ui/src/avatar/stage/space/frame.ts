/**
 * The overlay is the world (2026-10-15; docs/engine/contracts/STAGE.md § Bounds): pure maths, no three.js.
 *
 * The companion's size is set once (`companionHeightPx`, its standing height in stage pixels on the stage plane), so
 * the scale is fixed: pxPerUnit = companionHeightPx / standingHeight. The camera (perspective, pitch 0, looking down -Z)
 * stands at whatever distance makes that true, with the ground line (y = the feet) on `groundLinePx`. The walk and
 * flight bounds are then the visible frustum at the companion's depth minus its own swept size, so no pose is ever
 * clipped. A bigger stage gives more room; the companion keeps its size.
 *
 * All lengths are model units around the anchor (the placed spot): x right, y up, z toward the camera.
 */
import type { StageEdge, StageSizePx } from '../../contracts/stage.ts';
import type { FlightBounds, RoamBounds } from '../../companion/behaviour.ts';

/** What the engine measured of the companion (actor.ts), yaw-free, around its anchor. */
export interface BodyMetrics {
  /** Base pose top minus its feet. */
  standingHeight: number;
  /** The base pose's lowest point, relative to the anchor (the ground the feet stand on). */
  feetY: number;
  /** Horizontal radius of everything it does on the ground (standing, take-off, landing), around the anchor. */
  groundRadius: number;
  /**
   * Horizontal radius of the standing body alone: all a walk needs (the walk range, 2026-10-16). The take-off's
   * wider wing spread bounds only where it may take off and land. Absent: the walk is bounded by `groundRadius`.
   */
  standRadius?: number;
  /** The base pose's longest horizontal side: its footprint on a surface (SURFACE.md; walk needs two). */
  length?: number;
  /** The hover pose at the take-off clip's lift: horizontal radius, lowest and highest point (relative to the anchor). Null: it cannot fly. */
  air: { radius: number; yMin: number; yMax: number; lift: number } | null;
}

export interface FrameRequest {
  sizePx: StageSizePx;
  companionHeightPx: number;
  /** Stage pixels from the bottom up to the ground line (raised if the nearest swept body would leave the frame). */
  groundLinePx: number;
  /** Stage pixels from the top down that the companion may not enter. */
  ceilingPx: number;
  /** Vertical field of view, degrees. */
  fovDeg: number;
  /** The depth band around the anchor, [far, near] (near is toward the camera). */
  depth: [number, number];
  /** The flight's lowest altitude (the card's `flight.bounds.y[0]`). */
  minAltitude: number;
  body: BodyMetrics;
  /**
   * A flat stage (the desktop; an OBS source without ground geometry): its surfaces are lines on screen, which the
   * companion meets by its paws (contact.ts), so the declared ground line is kept, never raised.
   */
  flat?: boolean;
}

export interface StageFrame {
  sizePx: StageSizePx;
  fovDeg: number;
  pxPerUnit: number;
  /** Camera distance from the stage plane (z = 0). */
  distance: number;
  /** Camera height (and its target's) relative to the anchor. */
  cameraY: number;
  /** The ground line actually used (the declared one, or higher). */
  groundLinePx: number;
  ceilingPx: number;
  /** What the stage shows on the stage plane, units. */
  visible: { width: number; height: number };
  walk: RoamBounds | null;
  flight: { bounds: FlightBounds; landBounds: RoamBounds } | null;
  /** Why a walk or a flight does not fit (empty when both do). */
  notes: string[];
}

const rad = (deg: number) => (deg * Math.PI) / 180;

export function stageFrame(r: FrameRequest): StageFrame {
  const { widthPx: W, heightPx: H } = r.sizePx;
  const b = r.body;
  const t = Math.tan(rad(r.fovDeg) / 2), aspect = W / H;
  const ppu = r.companionHeightPx / b.standingHeight;
  const visH = H / ppu;
  const D = visH / (2 * t);
  const [far, near] = r.depth;
  // The ground line must be high enough that the nearest point of the body (near edge + its radius) stays on screen.
  const nearestGround = near + b.groundRadius;
  const groundLinePx = r.flat ? r.groundLinePx : Math.max(r.groundLinePx, Math.ceil(ppu * nearestGround * t - 1e-9));
  const cameraY = b.feetY - groundLinePx / ppu + visH / 2;
  const half = (z: number) => (D - z) * t; // half the visible height at depth z
  const halfWidth = (z: number) => half(z) * aspect;
  const top = (z: number) => cameraY + half(z) - (r.ceilingPx * (D - z)) / (D * ppu);
  const bottom = (z: number) => cameraY - half(z);
  const notes: string[] = [];

  // A walk needs only the standing body; take-off and landing need the swept wings (the landing area, below). A body of
  // radius r at (X, Z) stays inside a side of the frame while X + Z k + r sqrt(1 + k^2) <= D k (k = the side's slope,
  // tan(fov/2) * aspect): exact for the circle at every depth, so the walk's x range is set at z = 0 and tapers by k
  // toward the camera. (The old bound added r and the depth term r k: the same 1.26 u wasted at every size.)
  const k = t * aspect, slope = Math.sqrt(1 + k * k);
  const rs = b.standRadius ?? b.groundRadius;
  const wx = halfWidth(0) - rs * slope;
  const tx = halfWidth(0) - Math.max(0, near) * k - b.groundRadius * slope;
  const walk: RoamBounds | null = wx - Math.max(0, near) * k > 0 ? { x: [-wx, wx], z: [far, near], taper: k } : null;
  if (!walk) notes.push(`no walk: the stage (${W}x${H} px) is narrower than the companion's own width at ${r.companionHeightPx} px`);

  let flight: StageFrame['flight'] = null;
  const air = b.air;
  if (air && walk) {
    const zAir = near + air.radius; // the nearest point of the hover pose: the tightest place on screen
    const fx = halfWidth(zAir) - air.radius;
    const hi = top(zAir) - air.yMax + air.lift;
    const lo = Math.max(r.minAltitude, bottom(zAir) - air.yMin + air.lift);
    if (fx <= 0) notes.push('no flight: the stage is narrower than the hover pose');
    else if (tx <= 0) notes.push('no flight: the stage is narrower than the take-off\'s wing spread');
    else if (hi < air.lift || lo > air.lift) notes.push(`no flight: the stage has no room to hover at the take-off's lift (altitude ${air.lift.toFixed(3)} u; room ${lo.toFixed(3)} to ${hi.toFixed(3)} u)`);
    else {
      const lx = Math.min(walk.x[1], tx, fx); // it takes off and lands only where the wings fit
      flight = { bounds: { x: [-fx, fx], y: [lo, hi], z: [far, near] }, landBounds: { x: [-lx, lx], z: [far, near] } };
    }
  }
  return { sizePx: r.sizePx, fovDeg: r.fovDeg, pxPerUnit: ppu, distance: D, cameraY, groundLinePx, ceilingPx: r.ceilingPx, visible: { width: visH * aspect, height: visH }, walk, flight, notes };
}

/** Where a point (around the anchor) lands on the stage, in stage pixels from the top-left. */
export function project(f: StageFrame, p: { x: number; y: number; z: number }): { x: number; y: number } {
  const { widthPx: W, heightPx: H } = f.sizePx;
  const t = Math.tan(rad(f.fovDeg) / 2), depth = f.distance - p.z;
  return { x: W / 2 + (p.x / (depth * t * (W / H))) * (W / 2), y: H / 2 - ((p.y - f.cameraY) / (depth * t)) * (H / 2) };
}

/** The companion's swept body now, around the anchor: its place, radius and height range. */
export interface SweptBody { x: number; z: number; r: number; yMin: number; yMax: number }

/**
 * Where the swept body is on the stage: wholly inside, crossing an edge, or wholly outside one (left, right or top; the
 * ground is never an exit). Judged on the projected corners of the body's box, the ceiling counted as the top.
 */
export function whereIs(f: StageFrame, b: SweptBody): { where: 'inside' | 'crossing' | 'outside'; edge: StageEdge | null } {
  // The sides, exactly for the body's circle (radius r in the ground plane): a point (x, z) is left of the right side
  // while x - (D - z) k <= 0, so the circle's reach past it is X + Z k + r sqrt(1 + k^2) - D k (and mirrored on the left).
  const t = Math.tan(rad(f.fovDeg) / 2), k = t * (f.sizePx.widthPx / f.sizePx.heightPx), reach = b.r * Math.sqrt(1 + k * k);
  const side = (s: 1 | -1) => s * b.x + b.z * k - f.distance * k; // the centre's signed distance past a side
  const pastRight = side(1) + reach, pastLeft = side(-1) + reach;
  const wholeRight = side(1) - reach > 0, wholeLeft = side(-1) - reach > 0;
  // The top: the box's corners (its height range at the depth nearest the camera, where it reaches highest on screen).
  const ys = [b.yMin, b.yMax].flatMap((y) => [-b.r, b.r].map((dz) => project(f, { x: b.x, y, z: b.z + dz }).y));
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  if (pastRight <= 1e-9 && pastLeft <= 1e-9 && minY >= f.ceilingPx - 1e-9) return { where: 'inside', edge: null };
  if (wholeRight) return { where: 'outside', edge: 'right' };
  if (wholeLeft) return { where: 'outside', edge: 'left' };
  if (maxY < f.ceilingPx) return { where: 'outside', edge: 'top' };
  return { where: 'crossing', edge: pastRight > 1e-9 ? 'right' : pastLeft > 1e-9 ? 'left' : 'top' };
}
