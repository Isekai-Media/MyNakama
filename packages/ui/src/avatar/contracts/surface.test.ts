import { describe, it, expect } from 'vitest';
import { readContractDoc } from './testkit/docBlocks.ts';
import { SURFACE_PIN, EDGE_NORMALS, validateSurface, validateSurfaceSet, type Surface } from './surface.ts';

const doc = readContractDoc('SURFACE.md');
const ground = (over: Partial<Surface> = {}): Surface => ({
  id: 'ground', kind: 'ground', source: 'stage', y: 0, x: [-2, 2], z: [-0.3, 0.3],
  edges: { xMin: 'exit', xMax: 'exit', zNear: 'wall', zFar: 'wall' }, allows: ['stand', 'walk', 'takeoff', 'land'], ...over,
});
const perch = (over: Partial<Surface> = {}): Surface => ({
  id: 'rock', kind: 'perch', source: 'manifest', y: 0.3, x: [1.1, 1.4], z: [-0.1, 0.1],
  edges: { xMin: 'drop', xMax: 'drop', zNear: 'drop', zFar: 'drop' }, allows: ['perch', 'edge-sit'], ...over,
});

describe('the surface contract pinned to docs/engine/contracts/SURFACE.md', () => {
  it('the document pin equals the module', () => expect(doc.pin).toEqual(SURFACE_PIN));
  it('every example is legal and every refusal is refused', () => {
    expect(doc.examples.length).toBeGreaterThan(0);
    expect(doc.invalids.length).toBeGreaterThan(0);
    for (const ex of doc.examples) expect(validateSurface(ex)).toEqual([]);
    for (const bad of doc.invalids) expect(validateSurface(bad).length).toBeGreaterThan(0);
  });
  it('each side has its outward, horizontal unit normal', () => {
    for (const side of SURFACE_PIN.sides) {
      const [x, y, z] = EDGE_NORMALS[side];
      expect(y).toBe(0);
      expect(Math.hypot(x, y, z)).toBe(1);
    }
  });
});

describe('validateSurface', () => {
  it('refuses an unknown kind, source, edge kind and affordance', () => {
    expect(validateSurface({ ...perch(), kind: 'cliff' }).join()).toMatch(/kind/);
    expect(validateSurface({ ...perch(), source: 'guess' }).join()).toMatch(/source/);
    expect(validateSurface({ ...perch(), edges: { ...perch().edges, xMin: 'cliff' } }).join()).toMatch(/edges.xMin/);
    expect(validateSurface({ ...perch(), allows: ['dance'] }).join()).toMatch(/allows/);
  });
  it('holds the ground at y = 0 with no drop and no perch or edge-sit', () => {
    expect(validateSurface(ground({ y: 0.1 })).join()).toMatch(/y = 0/);
    expect(validateSurface(ground({ edges: { xMin: 'drop', xMax: 'exit', zNear: 'wall', zFar: 'wall' } })).join()).toMatch(/drop/);
    expect(validateSurface(ground({ allows: ['perch'] })).join()).toMatch(/perch/);
  });
  it('holds a ledge or perch above the ground', () => {
    expect(validateSurface(perch({ y: 0 })).join()).toMatch(/above the ground/);
  });
  it('lets only the ground exit, and only through its sides', () => {
    expect(validateSurface(perch({ edges: { xMin: 'exit', xMax: 'drop', zNear: 'drop', zFar: 'drop' } })).join()).toMatch(/exit/);
    expect(validateSurface(ground({ edges: { xMin: 'exit', xMax: 'exit', zNear: 'exit', zFar: 'wall' } })).join()).toMatch(/exit/);
  });
  it('never lets a perch be walked, and edge-sit needs a drop', () => {
    expect(validateSurface(perch({ allows: ['walk'] })).join()).toMatch(/walk/);
    expect(validateSurface(perch({ kind: 'ledge', edges: { xMin: 'wall', xMax: 'wall', zNear: 'wall', zFar: 'wall' } })).join()).toMatch(/edge-sit/);
  });
  it('refuses reversed extents', () => {
    expect(validateSurface(perch({ x: [1.4, 1.1] })).join()).toMatch(/\bx\b/);
    expect(validateSurface(perch({ z: [0.1, -0.1] })).join()).toMatch(/\bz\b/);
  });
});

describe('validateSurfaceSet', () => {
  it('needs exactly one ground and unique ids', () => {
    expect(validateSurfaceSet([ground(), perch()])).toEqual([]);
    expect(validateSurfaceSet([perch()]).join()).toMatch(/one ground/);
    expect(validateSurfaceSet([ground(), ground({ id: 'ground2' })]).join()).toMatch(/one ground/);
    expect(validateSurfaceSet([ground(), perch(), perch()]).join()).toMatch(/twice/);
  });
});
