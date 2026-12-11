/**
 * C6, the obstacle kind (phase D, item 14; docs/engine/contracts/WORLD_REQUIREMENTS.md row 10a): a solid
 * volume a world declares and the companion never shares space with. Scene space (contracts/space.ts): metres, +Y up,
 * yaw about +Y as `facing`. The geometry here works in any one unit; the engine converts a manifest's metres to the
 * companion's units once (companion/solids.ts).
 */
import { isObj, named, finite, isVec3 } from './check.ts';
import type { Vec3 } from './space.ts';

export const OBSTACLE_KINDS = ['box', 'cylinder'] as const;

/** A box: `center` and the full `size` [width x, height y, depth z] before `yawDeg` (about +Y, default 0). */
export interface BoxObstacle { id: string; kind: 'box'; center: Vec3; size: Vec3; yawDeg?: number }
/** An upright cylinder: `base` is the centre of its bottom. */
interface CylinderObstacle { id: string; kind: 'cylinder'; base: Vec3; radiusM: number; heightM: number }
export type ManifestObstacle = BoxObstacle | CylinderObstacle;

/** Every error in one obstacle entry (its place in the frame is the world validator's). */
export function validateObstacle(o: unknown, at: string): string[] {
  if (!isObj(o)) return [`${at} must be an object`];
  const errors: string[] = [];
  if (!named(o.id)) errors.push(`${at}.id must be a name`);
  if (o.kind === 'box') {
    if (!isVec3(o.center)) errors.push(`${at}.center must be [x, y, z] metres`);
    if (!isVec3(o.size) || o.size.some((v) => v <= 0)) errors.push(`${at}.size must be [width, height, depth], each > 0 metres`);
    if (o.yawDeg !== undefined && !finite(o.yawDeg)) errors.push(`${at}.yawDeg must be degrees`);
  } else if (o.kind === 'cylinder') {
    if (!isVec3(o.base)) errors.push(`${at}.base must be [x, y, z] metres (the centre of its bottom)`);
    const bad = [!finite(o.radiusM) || o.radiusM <= 0 ? 'radiusM' : '', !finite(o.heightM) || o.heightM <= 0 ? 'heightM' : ''].filter(Boolean);
    if (bad.length) errors.push(`${at}: ${bad.join(' and ')} must be > 0 metres`);
  } else errors.push(`${at}: kind must be one of ${OBSTACLE_KINDS.join(', ')}`);
  return errors;
}

/** Where an obstacle stands on the ground plane, and its height range. */
export function obstacleFootprint(o: ManifestObstacle): { x: number; z: number; y: [number, number] } {
  return o.kind === 'box'
    ? { x: o.center[0], z: o.center[2], y: [o.center[1] - o.size[1] / 2, o.center[1] + o.size[1] / 2] }
    : { x: o.base[0], z: o.base[2], y: [o.base[1], o.base[1] + o.heightM] };
}

/**
 * How far a circle of radius `r` at (x, z) reaches into the obstacle's footprint (> 0: they overlap), on the ground
 * plane, height aside. A box is tested in its own (yawed) frame: exact for the circle.
 */
export function footprintOverlap(o: ManifestObstacle, x: number, z: number, r: number): number {
  if (o.kind === 'cylinder') return o.radiusM + r - Math.hypot(x - o.base[0], z - o.base[2]);
  const yaw = ((o.yawDeg ?? 0) * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw);
  const dx = x - o.center[0], dz = z - o.center[2];
  // Into the box's own frame (the inverse of rotateByYaw).
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  const hx = o.size[0] / 2, hz = o.size[2] / 2;
  const ox = Math.abs(lx) - hx, oz = Math.abs(lz) - hz;
  if (ox <= 0 && oz <= 0) return r - Math.max(ox, oz); // the centre is inside: the circle reaches its radius past the nearest side
  return r - Math.hypot(Math.max(ox, 0), Math.max(oz, 0));
}

/**
 * How far an oriented rectangle reaches into the obstacle's footprint (> 0: they overlap), on the ground plane, height
 * aside: a body centred at (x, z) with its long side along `heading` (along = (sin h, cos h), across = (cos h, -sin h)),
 * `halfAlong` and `halfAcross` its half extents. Exact: separating axes against a box (the least overlap of the four
 * axes), the rectangle's nearest point against a cylinder.
 */
export function rectOverlap(o: ManifestObstacle, x: number, z: number, heading: number, halfAlong: number, halfAcross: number): number {
  const ax = Math.sin(heading), az = Math.cos(heading); // along
  const bx = Math.cos(heading), bz = -Math.sin(heading); // across
  if (o.kind === 'cylinder') {
    const dx = o.base[0] - x, dz = o.base[2] - z;
    const pa = dx * ax + dz * az, pb = dx * bx + dz * bz;
    const oa = Math.abs(pa) - halfAlong, ob = Math.abs(pb) - halfAcross;
    if (oa <= 0 && ob <= 0) return o.radiusM - Math.max(oa, ob); // the centre inside the rectangle
    return o.radiusM - Math.hypot(Math.max(oa, 0), Math.max(ob, 0));
  }
  const yaw = ((o.yawDeg ?? 0) * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw);
  // The box's own axes in the world (the inverse of footprintOverlap's turn into its frame).
  const ux = c, uz = -s, vx = s, vz = c, hu = o.size[0] / 2, hv = o.size[2] / 2;
  const dx = o.center[0] - x, dz = o.center[2] - z;
  let least = Infinity;
  for (const [nx, nz] of [[ax, az], [bx, bz], [ux, uz], [vx, vz]] as const) {
    const body = halfAlong * Math.abs(ax * nx + az * nz) + halfAcross * Math.abs(bx * nx + bz * nz);
    const solid = hu * Math.abs(ux * nx + uz * nz) + hv * Math.abs(vx * nx + vz * nz);
    least = Math.min(least, body + solid - Math.abs(dx * nx + dz * nz));
  }
  return least;
}

/**
 * How far a circle of radius `r` swept from (x0, z0) to (x1, z1) reaches into the obstacle's footprint (> 0: they
 * overlap), on the ground plane, height aside: `r` less the least distance from the segment to the footprint. Exact for
 * both kinds (a box in its own yawed frame: 0 where the segment crosses it, else the nearer of its ends and corners).
 */
export function capsuleOverlap(o: ManifestObstacle, x0: number, z0: number, x1: number, z1: number, r: number): number {
  if (o.kind === 'cylinder') return o.radiusM + r - segmentDistance(o.base[0], o.base[2], x0, z0, x1, z1);
  const yaw = ((o.yawDeg ?? 0) * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw);
  const local = (x: number, z: number): [number, number] => { const dx = x - o.center[0], dz = z - o.center[2]; return [dx * c - dz * s, dx * s + dz * c]; };
  const [ax, az] = local(x0, z0), [bx, bz] = local(x1, z1), hx = o.size[0] / 2, hz = o.size[2] / 2;
  if (crossesRect(ax, az, bx, bz, hx, hz)) return r + Math.min(hx, hz); // through it: deeper than any touch
  const toRect = (x: number, z: number) => Math.hypot(Math.max(Math.abs(x) - hx, 0), Math.max(Math.abs(z) - hz, 0));
  let d = Math.min(toRect(ax, az), toRect(bx, bz));
  for (const [cx, cz] of [[hx, hz], [hx, -hz], [-hx, hz], [-hx, -hz]] as const) d = Math.min(d, segmentDistance(cx, cz, ax, az, bx, bz));
  return r - d;
}

function segmentDistance(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0, dz = z1 - z0, len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - x0) * dx + (pz - z0) * dz) / len2)) : 0;
  return Math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t));
}

/** Does the segment meet the centred rectangle |x| <= hx, |z| <= hz (Liang-Barsky clipping)? */
function crossesRect(x0: number, z0: number, x1: number, z1: number, hx: number, hz: number): boolean {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dz = z1 - z0;
  for (const [p, q] of [[-dx, x0 + hx], [dx, hx - x0], [-dz, z0 + hz], [dz, hz - z0]] as const) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** Within this of a face is touching, not inside (a perch top on an obstacle's top; a body resting against a side). */
const OBSTACLE_EPS = 1e-6;

/** Would something standing at the point stand inside the obstacle? Its bottom counts (a trunk on the ground); its top does not (a perch's top). */
export function obstacleContains(o: ManifestObstacle, [x, y, z]: Vec3): boolean {
  const f = obstacleFootprint(o);
  return y >= f.y[0] - OBSTACLE_EPS && y < f.y[1] - OBSTACLE_EPS && footprintOverlap(o, x, z, 0) > OBSTACLE_EPS;
}
