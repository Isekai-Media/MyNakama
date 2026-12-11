/**
 * Placing a clip on a surface by its declared contact (SURFACE.md § Clip contact). Pure; surfaces in stage metres (the
 * surface model), the result in model units around the anchor with the heading in radians (0 faces +Z, the viewer).
 * - An edge-sit: yawed so its normal meets the edge's outward normal, its edge line on the edge, its `along` span inside
 *   the run (centred). Only a `drop` edge takes it.
 * - A perch: its footprint, turned to the heading asked (default the viewer), centred on the top; it must fit.
 */
import type { ClipContact } from '../contracts/clipContact.ts';
import { EDGE_NORMALS, type Surface, type SurfaceSide } from '../contracts/surface.ts';

interface ContactPlacement { x: number; z: number; y: number; heading: number }

/** The edge's position along its outward normal (the normal is a unit axis, so one coordinate, signed). */
function edgeDot(s: Surface, side: SurfaceSide): number {
  switch (side) {
    case 'xMin': return -s.x[0];
    case 'xMax': return s.x[1];
    case 'zFar': return -s.z[0];
    case 'zNear': return s.z[1];
  }
}

export function placeOnEdge(c: Extract<ClipContact, { kind: 'edge' }>, s: Surface, side: SurfaceSide, mpu: number): ContactPlacement | null {
  if (s.edges[side] !== 'drop') return null;
  const [Nx, , Nz] = EDGE_NORMALS[side];
  const heading = Math.atan2(Nx, Nz) - Math.atan2(c.normal[0], c.normal[2]);
  // The edge's own direction in the world (normal x up), and the run the surface gives along it, in units.
  const Ax = -Nz, Az = Nx;
  const proj = [s.x[0] * Ax + s.z[0] * Az, s.x[0] * Ax + s.z[1] * Az, s.x[1] * Ax + s.z[0] * Az, s.x[1] * Ax + s.z[1] * Az].map((v) => v / mpu);
  const runLo = Math.min(...proj), runHi = Math.max(...proj);
  const span = c.along[1] - c.along[0];
  if (span > runHi - runLo) return null;
  const along = (runLo + runHi) / 2 - (c.along[0] + c.along[1]) / 2;
  const normal = edgeDot(s, side) / mpu - c.offset;
  return { x: Nx * normal + Ax * along, z: Nz * normal + Az * along, y: s.y / mpu, heading };
}

export function placeOnFootprint(c: Extract<ClipContact, { kind: 'footprint' }>, s: Surface, mpu: number, heading = 0): ContactPlacement | null {
  const [x0, x1] = [s.x[0] / mpu, s.x[1] / mpu], [z0, z1] = [s.z[0] / mpu, s.z[1] / mpu];
  // The footprint's corners turned by the heading (its forward +Z to (sin h, cos h), its left +X to (cos h, -sin h)).
  const cos = Math.cos(heading), sin = Math.sin(heading);
  const xs: number[] = [], zs: number[] = [];
  for (const px of c.x) for (const pz of c.z) { xs.push(px * cos + pz * sin); zs.push(-px * sin + pz * cos); }
  const [fx0, fx1, fz0, fz1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  if (fx1 - fx0 > x1 - x0 + 1e-9 || fz1 - fz0 > z1 - z0 + 1e-9) return null;
  return { x: (x0 + x1) / 2 - (fx0 + fx1) / 2, z: (z0 + z1) / 2 - (fz0 + fz1) / 2, y: s.y / mpu, heading };
}
