// C6's geometry: a circle against a yawed box and an upright cylinder, and what "inside" means for a standing point.
import { describe, it, expect } from 'vitest';
import { footprintOverlap, obstacleContains, obstacleFootprint, rectOverlap, capsuleOverlap, validateObstacle, type ManifestObstacle } from './obstacle.ts';

const box: ManifestObstacle = { id: 'rock', kind: 'box', center: [0, 0.15, 0], size: [0.4, 0.3, 0.2] };
const trunk: ManifestObstacle = { id: 'trunk', kind: 'cylinder', base: [1, 0, 0], radiusM: 0.1, heightM: 1 };

describe('C6 geometry', () => {
  it('a box: the circle reaches in past a side, touches at its radius, and is clear beyond', () => {
    expect(footprintOverlap(box, 0.3, 0, 0.15)).toBeCloseTo(0.05, 9); // 0.1 past the side, radius 0.15
    expect(footprintOverlap(box, 0.35, 0, 0.15)).toBeCloseTo(0, 9);
    expect(footprintOverlap(box, 0.5, 0, 0.15)).toBeLessThan(0);
    expect(footprintOverlap(box, 0.3, 0.2, 0.15)).toBeCloseTo(0.15 - Math.hypot(0.1, 0.1), 9); // past a corner
  });
  it('a yawed box turns with its yaw (90°: its width runs along z)', () => {
    const turned: ManifestObstacle = { ...box, yawDeg: 90 } as ManifestObstacle;
    expect(footprintOverlap(turned, 0, 0.3, 0.15)).toBeCloseTo(0.05, 9);
    expect(footprintOverlap(turned, 0.3, 0, 0.15)).toBeLessThan(0);
  });
  it('a cylinder: centre distance against the two radii', () => {
    expect(footprintOverlap(trunk, 1.2, 0, 0.15)).toBeCloseTo(0.05, 9);
    expect(footprintOverlap(trunk, 1.3, 0, 0.15)).toBeLessThan(0);
  });
  it('inside counts the bottom, never the top (a perch on its top is standing on it)', () => {
    expect(obstacleContains(trunk, [1, 0, 0])).toBe(true);
    expect(obstacleContains(box, [0, 0.3, 0])).toBe(false);
    expect(obstacleContains(box, [0, 0.29, 0])).toBe(true);
    expect(obstacleFootprint(box).y).toEqual([0, 0.3]);
  });
  it('validates each kind with every reason', () => {
    expect(validateObstacle({ id: 'x', kind: 'cone' }, 'o').join()).toMatch(/kind/);
    expect(validateObstacle({ id: 'x', kind: 'box', center: [0, 0, 0], size: [1, -1, 1], yawDeg: 'a' }, 'o').join()).toMatch(/size.*yawDeg/);
    expect(validateObstacle(trunk, 'o')).toEqual([]);
  });
});

// Heading-aware bodies (2026-10-28): a body as an oriented rectangle on the ground plane, its long side along its heading
// (along = (sin h, cos h), across = (cos h, -sin h)), half extents in units. > 0: it overlaps; exact (separating axes).
describe('a circle swept along a segment against the footprints', () => {
  const box: ManifestObstacle = { id: 'b', kind: 'box', center: [0, 0.5, 0], size: [1, 1, 1] };
  const yawed: ManifestObstacle = { id: 'y', kind: 'box', center: [0, 0.5, 0], size: [1, 1, 1], yawDeg: 45 };
  const post: ManifestObstacle = { id: 'p', kind: 'cylinder', base: [0, 0, 0], radiusM: 0.2, heightM: 1 };
  it('a cylinder: its radius and r against the segment, the nearest point inside or at an end', () => {
    expect(capsuleOverlap(post, -1, 0.5, 1, 0.5, 0.1)).toBeCloseTo(0.3 - 0.5, 9);
    expect(capsuleOverlap(post, 0.6, 0, 2, 0, 0.1)).toBeCloseTo(0.3 - 0.6, 9);
  });
  it('a box: past its side, past its corner, and through it', () => {
    expect(capsuleOverlap(box, -2, 0.8, 2, 0.8, 0.2)).toBeCloseTo(0.2 - 0.3, 9);
    expect(capsuleOverlap(box, 0.8, 0.8, 2, 2, 0.2)).toBeCloseTo(0.2 - Math.hypot(0.3, 0.3), 9);
    expect(capsuleOverlap(box, -2, 0, 2, 0, 0.01)).toBeGreaterThan(0.01); // through: a segment crossing with no end inside
  });
  it('a yawed box: its corner toward the segment', () => {
    // At 45° its corner points along +x at 0.5·√2; a segment along z at x 0.8 passes it by 0.8 − 0.707.
    expect(capsuleOverlap(yawed, 0.8, -2, 0.8, 2, 0.1)).toBeCloseTo(0.1 - (0.8 - Math.SQRT1_2), 9);
  });
});

describe('an oriented body against the footprints', () => {
  const box: ManifestObstacle = { id: 'b', kind: 'box', center: [0, 0.5, 0], size: [1, 1, 1] };
  const yawed: ManifestObstacle = { id: 'y', kind: 'box', center: [0, 0.5, 0], size: [2, 1, 0.2], yawDeg: 90 };
  const post: ManifestObstacle = { id: 'p', kind: 'cylinder', base: [0, 0, 0], radiusM: 0.2, heightM: 1 };
  it('a box: a long thin body beside it along z is clear where a circle of its half-length would not be', () => {
    // A body 0.2 across and 2.0 along (heading 0, along z), centred 0.65 from the box's side: clear by 0.05.
    expect(rectOverlap(box, 0.65, 0, 0, 1, 0.1)).toBeCloseTo(-0.05, 9);
    expect(footprintOverlap(box, 0.65, 0, 1)).toBeGreaterThan(0); // the yaw-free circle of the same body hits
    // Turned across (heading 90°: its long side along x), it reaches in.
    expect(rectOverlap(box, 0.65, 0, Math.PI / 2, 1, 0.1)).toBeCloseTo(0.6, 9); // the least overlap of the axes (0.5 + 0.1 on z)
  });
  it('a yawed box turns with its yaw: the 2 × 0.2 slab at 90° runs along z', () => {
    expect(rectOverlap(yawed, 0.3, 0, 0, 0.5, 0.1)).toBeCloseTo(0.1 + 0.1 - 0.3, 9); // across: 0.1 + 0.1 against 0.3 apart
    expect(rectOverlap(yawed, 0, 1.4, 0, 0.5, 0.1)).toBeCloseTo(0.1, 9); // along the slab's long side, 1 + 0.5 against 1.4
  });
  it('a box rotated 45° is tested on its own axes (no false clear at the corner)', () => {
    const d = 0.5 + 0.1 * Math.SQRT2 + 0.05; // the body's corner toward a 45° heading, 0.05 short of the face
    expect(rectOverlap(box, d, 0, Math.PI / 4, 0.1, 0.1)).toBeLessThan(0);
    expect(rectOverlap(box, 0.5 + 0.1 * Math.SQRT2 - 0.05, 0, Math.PI / 4, 0.1, 0.1)).toBeGreaterThan(0);
  });
  it('a cylinder: the nearest point of the rectangle against its radius (the corner exact)', () => {
    expect(rectOverlap(post, 0.5, 0, 0, 1, 0.25)).toBeCloseTo(0.2 - 0.25, 9); // its side 0.25 from the post's centre
    expect(rectOverlap(post, 0.4, 1.2, 0, 1, 0.25)).toBeCloseTo(0.2 - Math.hypot(0.15, 0.2), 9); // past its corner
    expect(rectOverlap(post, 0, 0, 0, 1, 0.25)).toBeGreaterThan(0.2); // the centre inside the rectangle
  });
});
