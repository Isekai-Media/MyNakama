/**
 * The Companion Studio's camera (the engine half of the studio camera's frozen contract): a move of the preview's
 * DRAWN camera, applied to the renderer's orbit state. Session only: this module only computes; the renderer holds the
 * result in memory, never fires or saves it, and the stage (its bounds, screen box, director and gaze) stays on the
 * layout camera. Pure: no three.js, no renderer.
 *
 * - orbit [dtheta, dphi] adds to the azimuth and the polar angle around the target, with the sign of the renderer's own
 *   right-drag (the studio sends -dx * 0.01, -dy * 0.01); phi stays inside [PHI_MIN, pi - PHI_MIN].
 * - pan [dx, dy] is in stage pixels, +x right and +y down: the scene follows the cursor. The target slides along the
 *   camera's right and up vectors at worldPerPx = 2 * distance * tan(fov / 2) / stageHeightPx.
 * - dolly k multiplies the distance, inside [DOLLY_MIN, DOLLY_MAX] times the layout's distance.
 * - After any move the camera is never inside the companion: the distance grows along its own ray until the camera is
 *   outside the companion's bounding sphere (that wins over DOLLY_MAX).
 */

export interface CameraMove { orbit?: [number, number]; pan?: [number, number]; dolly?: number }
export interface Vec3 { x: number; y: number; z: number }
/** The renderer's orbit state: azimuth theta about +Y (0 faces +Z), polar phi from +Y, the distance and the target. */
export interface OrbitState { theta: number; phi: number; radius: number; target: Vec3 }
export interface MoveContext {
  fovDeg: number;
  stageHeightPx: number;
  /** The stage layout's own distance: the dolly's limits are relative to it. */
  layoutDistance: number;
  /** The companion's bounding sphere (world units); the camera stays outside it. Null: nothing to avoid. */
  avoid: { center: Vec3; radius: number } | null;
}

/** The polar clamp (as setCameraState's), radians from either pole. */
export const PHI_MIN = 0.12;
/** The dolly's limits, times the layout's distance. */
export const DOLLY_MIN = 0.25;
export const DOLLY_MAX = 4;
/** Room kept between the camera and the companion's sphere (a near plane's worth), world units. */
export const AVOID_MARGIN = 0.1;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The camera's position for an orbit state. */
export function cameraPosition(s: OrbitState): Vec3 {
  const sp = Math.sin(s.phi);
  return { x: s.target.x + s.radius * sp * Math.sin(s.theta), y: s.target.y + s.radius * Math.cos(s.phi), z: s.target.z + s.radius * sp * Math.cos(s.theta) };
}

/** The camera's right and up vectors (three.js lookAt with +Y up) for an orbit state. */
export function cameraAxes(s: OrbitState): { right: Vec3; up: Vec3 } {
  const st = Math.sin(s.theta), ct = Math.cos(s.theta), sp = Math.sin(s.phi), cp = Math.cos(s.phi);
  return { right: { x: ct, y: 0, z: -st }, up: { x: -cp * st, y: sp, z: -cp * ct } };
}

/** The state after a move (a new object; the input is untouched). Non-finite parts of the move are ignored. */
export function applyCameraMove(s: OrbitState, move: CameraMove, ctx: MoveContext): OrbitState {
  let { theta, phi, radius } = s;
  let target = { ...s.target };
  if (move.orbit && finite(move.orbit[0]) && finite(move.orbit[1])) {
    theta += move.orbit[0];
    phi = Math.min(Math.PI - PHI_MIN, Math.max(PHI_MIN, phi + move.orbit[1]));
  }
  if (move.pan && finite(move.pan[0]) && finite(move.pan[1]) && ctx.stageHeightPx > 0) {
    const perPx = (2 * radius * Math.tan(((ctx.fovDeg * Math.PI) / 180) / 2)) / ctx.stageHeightPx;
    const { right, up } = cameraAxes({ theta, phi, radius, target });
    const a = -move.pan[0] * perPx, b = move.pan[1] * perPx; // the scene follows the cursor: the camera goes the other way
    target = { x: target.x + right.x * a + up.x * b, y: target.y + right.y * a + up.y * b, z: target.z + right.z * a + up.z * b };
  }
  if (finite(move.dolly) && move.dolly > 0) {
    radius = Math.min(DOLLY_MAX * ctx.layoutDistance, Math.max(DOLLY_MIN * ctx.layoutDistance, radius * move.dolly));
  }
  return { theta, phi, radius: outside({ theta, phi, radius, target }, ctx.avoid), target };
}

/** The least distance (at least the state's own) along the camera's ray from the target that is outside the sphere. */
function outside(s: OrbitState, avoid: MoveContext['avoid']): number {
  if (!avoid) return s.radius;
  const p = cameraPosition({ ...s, radius: 1 }), d = { x: p.x - s.target.x, y: p.y - s.target.y, z: p.z - s.target.z };
  const o = { x: s.target.x - avoid.center.x, y: s.target.y - avoid.center.y, z: s.target.z - avoid.center.z };
  const R = avoid.radius + AVOID_MARGIN, b = d.x * o.x + d.y * o.y + d.z * o.z, c = o.x * o.x + o.y * o.y + o.z * o.z - R * R;
  const disc = b * b - c;
  if (disc <= 0) return s.radius; // the ray never enters the sphere
  const far = -b + Math.sqrt(disc); // where the ray leaves it
  return far > s.radius && -b - Math.sqrt(disc) < s.radius ? far : s.radius;
}
