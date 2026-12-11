// Placing a clip by its contact (SURFACE.md § Clip contact): an edge-sit is yawed so its normal meets the surface edge's
// outward normal, with its edge line on the edge and its span inside the run; a perch's footprint is centred on the top.
import { describe, it, expect } from 'vitest';
import type { Surface } from '../contracts/surface.ts';
import { rotateByYaw } from '../contracts/space.ts';
import { placeOnEdge, placeOnFootprint } from './placement.ts';

const MPU = 0.5; // 1 unit = 0.5 m, so metres double into units
const rock: Surface = { id: 'rock', kind: 'perch', source: 'manifest', y: 0.3, x: [1.0, 1.6], z: [-0.2, 0.2], edges: { xMin: 'drop', xMax: 'drop', zNear: 'drop', zFar: 'wall' }, allows: ['perch', 'edge-sit'] };
const edge = { kind: 'edge' as const, affordance: 'edge-sit' as const, normal: [0, 0, 1] as [number, number, number], offset: 0.1, along: [-0.2, 0.2] as [number, number], hangs: ['tail'], basis: 'x' };

describe('placeOnEdge', () => {
  it('on the xMax edge: the clip\'s forward normal turns to +X, its edge line on the edge, centred along the run', () => {
    const p = placeOnEdge(edge, rock, 'xMax', MPU)!;
    expect(p.heading).toBeCloseTo(Math.PI / 2, 9);
    const n = rotateByYaw(edge.normal, (p.heading * 180) / Math.PI);
    expect(n[0]).toBeCloseTo(1, 9);
    // The clip's edge line (companion point normal * offset) lands on x = 1.6 m = 3.2 u.
    expect(p.x + n[0] * edge.offset).toBeCloseTo(1.6 / MPU, 9);
    expect(p.z).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0.3 / MPU, 9);
  });
  it('on the zNear edge (a window top\'s front, legs toward the viewer): facing +Z, along x', () => {
    const p = placeOnEdge(edge, rock, 'zNear', MPU)!;
    expect(p.heading).toBeCloseTo(0, 9);
    expect(p.z + edge.offset).toBeCloseTo(0.2 / MPU, 9);
    expect(p.x).toBeCloseTo(1.3 / MPU, 9);
  });
  it('a wall is not an edge to sit on; a run shorter than the clip\'s span refuses it', () => {
    expect(placeOnEdge(edge, rock, 'zFar', MPU)).toBeNull();
    const narrow = { ...rock, z: [-0.05, 0.05] as [number, number] };
    expect(placeOnEdge(edge, narrow, 'xMax', MPU)).toBeNull(); // 0.2 u of run against a 0.4 u span
  });
});

describe('placeOnFootprint', () => {
  const fp = { kind: 'footprint' as const, affordance: 'perch' as const, x: [-0.1, 0.1] as [number, number], z: [-0.3, 0.1] as [number, number], hangs: [], basis: 'x' };
  it('centres the footprint on the perch top, facing the viewer', () => {
    const p = placeOnFootprint(fp, rock, MPU)!;
    expect(p.heading).toBe(0);
    expect(p.x).toBeCloseTo(1.3 / MPU, 9);
    expect(p.z).toBeCloseTo(0 - (-0.3 + 0.1) / 2, 9);
  });
  it('a top smaller than the footprint refuses it', () => {
    expect(placeOnFootprint({ ...fp, x: [-1, 1] }, rock, MPU)).toBeNull();
  });
});
