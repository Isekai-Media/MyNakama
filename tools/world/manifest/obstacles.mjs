// C6, the world's solids (WORLD_REQUIREMENTS.md row 10a; SCENE_MANIFEST.md § Obstacles): the geometry the manifest
// checks ask of one obstacle. Its meaning is the engine's (packages/ui/src/avatar/contracts/obstacle.ts): a box is
// { center, size [w, h, d] before yawDeg about +Y }, a cylinder is { base (the centre of its bottom), radiusM, heightM },
// metres. Standing on a top is not inside; the bottom counts (a trunk on the ground).
//   import { obstacleFootprint, obstacleContains, obstacleCovers } from './obstacles.mjs'

/** Within this of a face is touching, not inside (the engine's OBSTACLE_EPS). */
const EPS = 1e-6;
/** Covering is inclusive by this much (a vertex on a face, written to the millimetre). */
const COVER_EPS = 2e-3;

/** Where an obstacle stands on the ground plane, and its height range. */
export function obstacleFootprint(o) {
  return o.kind === 'box'
    ? { x: o.center[0], z: o.center[2], y: [o.center[1] - o.size[1] / 2, o.center[1] + o.size[1] / 2] }
    : { x: o.base[0], z: o.base[2], y: [o.base[1], o.base[1] + o.heightM] };
}

/** How far the point (x, z) lies inside the obstacle's footprint (> 0 inside, < 0 outside), height aside. */
function depthInside(o, x, z) {
  if (o.kind === 'cylinder') return o.radiusM - Math.hypot(x - o.base[0], z - o.base[2]);
  const yaw = ((o.yawDeg ?? 0) * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw);
  const dx = x - o.center[0], dz = z - o.center[2];
  const lx = dx * c - dz * s, lz = dx * s + dz * c;               // into the box's own frame (the engine's inverse yaw)
  const ox = Math.abs(lx) - o.size[0] / 2, oz = Math.abs(lz) - o.size[2] / 2;
  return ox <= 0 && oz <= 0 ? -Math.max(ox, oz) : -Math.hypot(Math.max(ox, 0), Math.max(oz, 0));
}

/** Would something standing at the point stand inside the obstacle? The engine's obstacleContains. */
export function obstacleContains(o, [x, y, z]) {
  const f = obstacleFootprint(o);
  return y >= f.y[0] - EPS && y < f.y[1] - EPS && depthInside(o, x, z) > EPS;
}

/** Is the point inside or on the obstacle (its faces included, to the millimetre)? `slack` lifts the top that far. */
export function obstacleCovers(o, [x, y, z], slack = 0) {
  const f = obstacleFootprint(o);
  return y >= f.y[0] - COVER_EPS && y <= f.y[1] + slack + COVER_EPS && depthInside(o, x, z) >= -COVER_EPS;
}

/** Does the obstacle swallow the perch's top (its volume runs through y over any part of the top face)? */
export function swallowsPerch(o, p) {
  const n = 8;
  for (let i = 0; i <= n; i++) for (let k = 0; k <= n; k++) {
    const x = p.x[0] + ((p.x[1] - p.x[0]) * i) / n, z = p.z[0] + ((p.z[1] - p.z[0]) * k) / n;
    if (obstacleContains(o, [x, p.y, z])) return true;
  }
  return false;
}
