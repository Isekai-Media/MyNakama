/**
 * Pure 2D floor-plane navigation helpers for the lite avatar (no three.js / DOM),
 * so the collision math is unit-testable headlessly. The renderer adapts its
 * THREE.Vector3 positions to/from the plain {x,z} the engine reasons about here.
 *
 * s-collision-nav: the avatar must respect walkable bounds AND stop CLIPPING through
 * footprinted props — sliding around furniture rather than stalling on it. Footprints
 * come from explicit asset metadata (asset-contract / FLAG-D `collision:{solid,radius}`)
 * with a graceful fallback to bbox inference, so older props behave exactly as before.
 */

/** A blocking footprint on the floor plane: centre (x,z) + radius (m). */
export interface Circle {
  x: number;
  z: number;
  r: number;
}

interface Vec2 {
  x: number;
  z: number;
}

/**
 * Resolve a body of radius `bodyR` moving `from → to` against solid `obstacles`,
 * SLIDING along contact (preserving tangential motion) instead of stopping dead, then
 * hard-depenetrating so it can never end up inside a prop. Returns the resolved point.
 *
 * Two passes:
 *  1. tangential slide — for every obstacle the step would drive INTO, strip the inward
 *     radial component of the motion so the body glides around the furniture;
 *  2. depenetration — a final push-out for any residual overlap (corners / multi-prop
 *     pinches), iterated a few times so two adjacent props can't trap the body inside.
 */
export function slideCollision(from: Vec2, to: Vec2, bodyR: number, obstacles: Circle[]): Vec2 {
  let dx = to.x - from.x;
  let dz = to.z - from.z;

  // Pass 1 — tangential slide: cancel motion heading into a contact.
  for (const o of obstacles) {
    const min = o.r + bodyR;
    // normal = from the obstacle centre toward where we currently stand
    let nx = from.x - o.x;
    let nz = from.z - o.z;
    const nd = Math.hypot(nx, nz);
    if (nd === 0) continue;
    nx /= nd;
    nz /= nd;
    const inward = dx * nx + dz * nz; // < 0 ⇒ moving toward the obstacle
    if (inward >= 0) continue;
    // signed distance along the normal at the *next* (un-slid) position
    const nextAlong = (from.x + dx - o.x) * nx + (from.z + dz - o.z) * nz;
    if (nextAlong < min) {
      dx -= inward * nx;
      dz -= inward * nz;
    }
  }

  let x = from.x + dx;
  let z = from.z + dz;

  // Pass 2 — hard depenetration (iterate for corners / pinches).
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const o of obstacles) {
      const min = o.r + bodyR;
      const ox = x - o.x;
      const oz = z - o.z;
      const d = Math.hypot(ox, oz);
      if (d > 1e-9 && d < min) {
        x = o.x + (ox / d) * min;
        z = o.z + (oz / d) * min;
        moved = true;
      } else if (d <= 1e-9) {
        // dead-centre overlap: shove out along +x deterministically
        x = o.x + min;
        moved = true;
      }
    }
    if (!moved) break;
  }

  return { x, z };
}

/**
 * Ease the avatar's nav speed for one frame so it ramps up from rest and tapers to a
 * stop instead of popping to full speed / stopping dead. Returns the next speed (m/s):
 *  - the TARGET is `cruise`, but within `decelBand` metres of the goal it tapers down
 *    proportionally (to a `minSpeed` floor so it still closes the last few cm);
 *  - the current speed moves toward that target by at most `accel * dt` (the ramp).
 * `decelBand <= 0` disables the taper (continuous loco-test paths cruise straight
 * through their waypoints — only a genuine arrival decelerates).
 */
export function easeNavSpeed(
  cur: number,
  cruise: number,
  dist: number,
  dt: number,
  opts: { accel: number; decelBand: number; minSpeed?: number },
): number {
  const minSpeed = opts.minSpeed ?? 0.15;
  const target =
    opts.decelBand > 0 && dist < opts.decelBand
      ? Math.max(minSpeed, cruise * (dist / opts.decelBand))
      : cruise;
  const maxStep = opts.accel * dt;
  if (target > cur) return Math.min(target, cur + maxStep);
  return Math.max(target, cur - maxStep);
}

/**
 * True when `p` is a stand-able spot — at least `margin` metres clear of every solid
 * obstacle (body radius included). Used to reject wander/roam targets that sit inside
 * furniture (which would just make the avatar walk in and stall against it).
 */
export function isPointClear(p: Vec2, bodyR: number, obstacles: Circle[], margin = 0): boolean {
  for (const o of obstacles) {
    if (Math.hypot(p.x - o.x, p.z - o.z) < o.r + bodyR + margin) return false;
  }
  return true;
}

/**
 * Resolve a prop's blocking footprint from EXPLICIT metadata (asset-contract / FLAG-D
 * `collision:{solid,radius}`) with a graceful fallback to the bbox-inferred radius when
 * the metadata is absent — so existing props (no metadata) behave exactly as before.
 *
 * - airborne props never block (radius 0, not solid) regardless of metadata;
 * - explicit `solid:false` → pass-through; explicit `radius` → that footprint;
 * - otherwise infer: solid when the (bbox) radius reaches `solidThreshold`.
 */
export function propFootprint(opts: {
  collision?: { solid?: boolean; radius?: number };
  bboxRadius: number;
  airborne: boolean;
  solidThreshold: number;
}): { radius: number; solid: boolean } {
  const { collision, bboxRadius, airborne, solidThreshold } = opts;
  if (airborne) return { radius: 0, solid: false };
  const radius = collision?.radius != null ? collision.radius : bboxRadius;
  const solid = collision?.solid != null ? collision.solid : radius >= solidThreshold;
  return { radius, solid: solid && radius > 0 };
}
