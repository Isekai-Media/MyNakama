/**
 * The space every engine contract and the world's manifest share (docs/engine/contracts/README.md § Space):
 * metres, right-handed, +Y up, +Z toward the camera, +X to the viewer's right; yaw in degrees, 0 facing +Z,
 * positive counter-clockwise seen from above (three.js `rotation.y`).
 */

export type Vec3 = [number, number, number];

export const SPACE_PIN = {
  contract: 'space',
  version: 1,
  units: 'metres',
  up: '+Y',
  towardCamera: '+Z',
  right: '+X',
  origin: 'ground line, stage centre, stage plane z=0',
  yaw: 'degrees about +Y, 0 faces +Z, positive counter-clockwise from above',
  screen: 'stage pixels, origin top-left, +y down',
} as const;

/** The direction a yaw faces, as a unit vector on the ground plane. */
export function yawToVector(yawDeg: number): Vec3 {
  const r = (yawDeg * Math.PI) / 180;
  return [Math.sin(r), 0, Math.cos(r)];
}

/** A local offset turned by a yaw (the same rotation as three.js `rotation.y`). */
export function rotateByYaw([x, y, z]: Vec3, yawDeg: number): Vec3 {
  const r = (yawDeg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return [x * c + z * s, y, -x * s + z * c];
}
