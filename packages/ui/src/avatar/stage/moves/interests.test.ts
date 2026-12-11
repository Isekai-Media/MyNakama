// What there is to look at (the idle gaze, part 2, E3): the world's things (its props, the balls where they
// are now, its perches, spots and air objects), in the companion's units around the anchor, or, on a bare stage, the
// ground and the air on either side of it; only what is in front of it (within IDLE_REACH_DEG of its facing) and not
// at its own feet.
import { describe, it, expect } from 'vitest';
import { IDLE_REACH_DEG, interestsAround } from './interests.ts';
import type { WorldManifest } from '../../contracts/world.ts';
import { libraryWorld } from '../worlds.testkit.ts';

/** The Stone world (a perch and two spots; no props or air objects of its own) and fixtures for what it lacks. */
const stone = (): WorldManifest => libraryWorld('obs_stage_stone');
/** The savanna's ball and canopy as its scene placed them before the cut (2026-12-10): fixtures, so the prop and air rules stay pinned. */
const BALL = { id: 'ball', ref: 'ball', pos: [0.12, 0.06, 0.3] as [number, number, number], facing: -90,
  affordances: [{ kind: 'carry' as const, contact: [0, 0, 0] as [number, number, number] }, { kind: 'push' as const, contact: [0, 0, -0.06] as [number, number, number] }],
  physics: { massKg: 0.06, radiusM: 0.06, bounce: 0.6, friction: 0.6, rollingResistance: 0.05 } };
const CANOPY = { id: 'canopy', center: [1.3, 1.4, -0.48] as [number, number, number], radiusM: 0.16 };
const stoneWithThings = (): WorldManifest => ({ ...stone(), props: [BALL], airObjects: [CANOPY] } as WorldManifest);
const BODY = { x: 0, z: 0, heading: 0, head: { x: 0, y: 0.6, z: 0.1 }, standingHeight: 0.7, feetY: 0 };

/** The angle off its facing (heading 0 faces +z, the viewer), degrees. */
const off = (p: { x: number; z: number }, b = BODY) => {
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading), dx = p.x - b.x, dz = p.z - b.z;
  return (Math.abs(Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz)) * 180) / Math.PI;
};

describe('interestsAround', () => {
  it('a world: its props, perches, spots and air objects, scaled into its units and stood on its feet line', () => {
    const w = stoneWithThings(), mpu = 0.5;
    const all = interestsAround({ world: w, balls: [], metresPerUnit: mpu, body: { ...BODY, heading: 0 }, reachDeg: 180 });
    const ids = all.map((i) => i.id);
    for (const p of w.props ?? []) expect(ids).toContain(p.id);
    for (const p of w.perches ?? []) expect(ids).toContain(p.id);
    for (const s of (w as unknown as { spots: Array<{ id: string }> }).spots) expect(ids).toContain(s.id);
    for (const a of w.airObjects ?? []) expect(ids).toContain(a.id);
    const canopy = all.find((i) => i.id === 'canopy')!, c = w.airObjects!.find((a) => a.id === 'canopy')!.center;
    expect(canopy.at).toEqual({ x: c[0] / mpu, y: BODY.feetY + c[1] / mpu, z: c[2] / mpu });
  });

  it('a ball is where it is now, not where the manifest put it', () => {
    const w = stoneWithThings();
    const all = interestsAround({ world: w, balls: [{ id: 'ball', pos: { x: 0.5, y: 0.06, z: 0.2 } }], metresPerUnit: 1, body: BODY, reachDeg: 180 });
    expect(all.find((i) => i.id === 'ball')!.at).toEqual({ x: 0.5, y: 0.06, z: 0.2 });
  });

  it('only what is in front of it (within the reach of its facing), and nothing at its own feet', () => {
    const w = stoneWithThings();
    let any = 0;
    for (const heading of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const body = { ...BODY, heading };
      const seen = interestsAround({ world: w, balls: [], metresPerUnit: 1, body });
      any += seen.length;
      for (const i of seen) {
        expect(off(i.at, body)).toBeLessThanOrEqual(IDLE_REACH_DEG + 1e-9);
        expect(Math.hypot(i.at.x - body.x, i.at.z - body.z) + Math.abs(i.at.y - body.head.y)).toBeGreaterThan(0.3 * body.standingHeight);
      }
    }
    expect(any).toBeGreaterThan(0); // the turns see something: the filter is not passing an empty list
  });

  it('a bare stage (no world): the ground and the air on either side of it, in front of it, around where it stands', () => {
    const body = { ...BODY, x: 1.2, z: -0.1 };
    const seen = interestsAround({ world: null, balls: [], metresPerUnit: 1, body });
    expect(seen.length).toBeGreaterThanOrEqual(4);
    expect(seen.some((i) => i.at.x < body.x) && seen.some((i) => i.at.x > body.x)).toBe(true);
    expect(seen.some((i) => i.at.y <= body.feetY + 1e-9) && seen.some((i) => i.at.y > body.head.y)).toBe(true);
    for (const i of seen) expect(off(i.at, body)).toBeLessThanOrEqual(IDLE_REACH_DEG + 1e-9);
  });
});
