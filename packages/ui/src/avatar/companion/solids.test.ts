// C6 on the life (phase D, item 14; Calm r2 N1/N2, Lively r2 N1/N2, Hyper r2 N1/N2): a box and a cylinder
// on a fixture stage, and the machine's own picks (walk goals and paths, pivots, legs, drifts, glides, hover points,
// landing points) never share space with them. Headless, the pure core only; the real D3 on a stage is in
// navigator/solids.test.ts.
import { describe, it, expect } from 'vitest';
import { FLYER_HELD, FLYER_LIFT, flyerData } from './testkit/flyer.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { SolidField, type SolidBodies, type SolidWorld } from './solids.ts';
import type { ManifestObstacle } from '../contracts/obstacle.ts';

const FPS = 30;
const HELD = FLYER_HELD, LIFT = FLYER_LIFT, data = () => flyerData();
const BODIES: SolidBodies = { ground: { r: 0.12, yMin: 0, yMax: 0.3 }, air: { r: 0.18, yMin: 0.4, yMax: 0.85 }, takeOffRadius: 0.2 };

/** The rock walls the walk lane at x 0.35..0.55 (the full depth, low enough to fly over); the trunk stands at x -0.5, tall. */
const ROCK: ManifestObstacle = { id: 'rock', kind: 'box', center: [0.45, 0.15, 0], size: [0.2, 0.3, 0.6] };
const TRUNK: ManifestObstacle = { id: 'trunk', kind: 'cylinder', base: [-0.5, 0, 0], radiusM: 0.06, heightM: 1.4 };
const field = (solids: ManifestObstacle[], eye: SolidWorld['eye'] = null) => new SolidField({ solids, eye }, BODIES);

const machine = (seed: number, f: SolidField | null) => {
  const m = new CompanionMachine(data(), HELD, seededRandom(seed), { lift: LIFT });
  if (f) m.setSolids(f);
  return m;
};

/** Every frame: the body it has in that mode against the field (standing, hovering, or the take-off/landing column). */
function life(m: CompanionMachine, f: SolidField, seconds: number) {
  const plays: Play[] = [m.start()];
  const inside: string[] = [];
  for (let i = 0; i < seconds * FPS; i++) {
    plays.push(...m.step(1 / FPS));
    const p = m.placement, s = m.state, t = ((i + 1) / FPS).toFixed(2);
    const hit = !s.flying ? f.standing(p.x, p.z) : s.mode === 'hover' || s.mode === 'fly' ? f.hovering(p.x, p.z, p.y) : f.column(p.x, p.z, p.y);
    if (hit) inside.push(`${t} s ${s.mode} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) alt ${p.y.toFixed(2)} inside '${hit.id}'`);
  }
  return { plays, inside };
}

describe('the life never shares space with a solid', () => {
  it('a box and a cylinder: 20 minutes on four seeds, every frame clear, and it still walks and flies', () => {
    const f = field([ROCK, TRUNK]);
    for (const seed of [1, 2, 3, 4]) {
      const m = machine(seed, f);
      const { plays, inside } = life(m, f, 1200);
      expect(inside.slice(0, 5), `seed ${seed}`).toEqual([]);
      expect(plays.filter((p) => p.reason === 'walk').length, `seed ${seed} walks`).toBeGreaterThanOrEqual(3);
      expect(plays.filter((p) => p.reason === 'takeoff').length, `seed ${seed} flies`).toBeGreaterThanOrEqual(1);
    }
  });

  it('a path that grazes a thin solid between two samples still meets it (the final pass: 0.239 against a 0.240 reach)', () => {
    const f = field([TRUNK]);
    // The air body (r 0.18) past the trunk (r 0.06) along z -0.239, from x -0.9: the samples fall 0.09 apart, none at x -0.5.
    expect(f.airPath(-0.9, -0.239, 0, 0.0, -0.239, 0)?.id).toBe('trunk');
    expect(f.airPath(-0.9, -0.241, 0, 0.0, -0.241, 0)).toBeNull();
  });

  it('a goal behind a solid, seen from the camera, is never a walk\'s end; the refusals are noted', () => {
    // A wide screen in front of the lane (z 0.15..0.25), as tall as the dragon: anything behind it at x -0.3..0.3 is hidden.
    const screen: ManifestObstacle = { id: 'hedge', kind: 'box', center: [0, 0.2, 0.2], size: [0.6, 0.4, 0.1] };
    const f = field([screen], { x: 0, y: 0.3, z: 4 });
    const m = new CompanionMachine(data(), HELD, seededRandom(5), { lift: null }); // the ground alone: walks
    m.relocate(-0.6, -0.1);
    m.setSolids(f);
    const ends: string[] = [];
    let moving = false;
    m.start();
    for (let i = 0; i < 1200 * FPS; i++) {
      m.step(1 / FPS);
      // Where a walk comes to rest (its travel runs on through the stop's fade after the walk loop ends).
      const p = m.placement;
      if (moving && !p.moving && f.hiddenStanding(p.x, p.z)) ends.push(`${(i / FPS).toFixed(1)} s at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
      moving = p.moving;
    }
    expect(ends).toEqual([]);
    expect(m.takeSolidNotes().some((n) => /hidden behind 'hedge'/.test(n))).toBe(true);
  });

  it('placed inside a solid, it is moved out to the nearest clear spot, with a note', () => {
    const f = field([ROCK]);
    const m = new CompanionMachine(data(), HELD, seededRandom(6), { lift: LIFT });
    m.relocate(0.45, 0);
    m.setSolids(f);
    const p = m.placement;
    expect(f.standing(p.x, p.z)).toBeNull();
    expect(Math.abs(p.x - 0.45)).toBeLessThan(0.25); // the nearest side, not across the stage
    expect(m.takeSolidNotes().join()).toMatch(/inside 'rock': moved out to x/);
  });

  it('a world without solids behaves as today: the same plays, draw for draw, as a machine never given a field', () => {
    const far = field([{ id: 'far', kind: 'box', center: [50, 0.5, 0], size: [1, 1, 1] }]);
    const a = machine(7, null), b = machine(7, far);
    const pa: Play[] = [a.start()], pb: Play[] = [b.start()];
    for (let i = 0; i < 600 * FPS; i++) { pa.push(...a.step(1 / FPS)); pb.push(...b.step(1 / FPS)); }
    expect(pb).toEqual(pa);
  });
});

// Heading-aware bodies (2026-10-28): a straight path sweeps the body's own box along its heading (a walk, a leg, a drift
// and a glide each turn in place first, then travel straight). The spots where it turns keep the yaw-free circle.
describe('heading-aware bodies: the box along the way, the circle where it turns', () => {
  // A body 0.30 across and 0.40 along: its yaw-free circle is r 0.25 (the half-diagonal). Two posts make a lane 0.40 wide:
  // narrower than the circle (0.50), wider than the body (0.30).
  const BOX = { along: 0.2, across: 0.15, offAlong: 0, offAcross: 0 };
  const OBODIES: SolidBodies = { ground: { r: 0.25, yMin: 0, yMax: 0.3, box: BOX }, air: { r: 0.25, yMin: 0.4, yMax: 0.85, box: BOX }, takeOffRadius: 0.25 };
  const posts = (gap: number): ManifestObstacle[] => [-1, 1].map((side) => ({ id: `post${side}`, kind: 'cylinder', base: [side * (gap / 2 + 0.05), 0, 0], radiusM: 0.05, heightM: 2 }));
  const lane = new SolidField({ solids: posts(0.40), eye: null }, OBODIES);
  const circles = new SolidField({ solids: posts(0.40), eye: null }, { ground: { r: 0.25, yMin: 0, yMax: 0.3 }, air: { r: 0.25, yMin: 0.4, yMax: 0.85 }, takeOffRadius: 0.25 });

  it('a walk and a leg straight down a lane narrower than the circle but wider than the body pass; the circle does not', () => {
    expect(circles.walkPath(0, -1, 0, 1)?.id).toMatch(/^post/);
    expect(lane.walkPath(0, -1, 0, 1)).toBeNull();
    expect(circles.airPath(0, -1, 0, 0, 1, 0)?.id).toMatch(/^post/);
    expect(lane.airPath(0, -1, 0, 0, 1, 0.1)).toBeNull();
  });

  it('the same body crossing the lane sideways meets a post: the box is along its heading, never a free pass', () => {
    expect(lane.walkPath(-1, 0, 1, 0)?.id).toMatch(/^post/);
    expect(lane.airPath(-1, 0, 0, 1, 0, 0)?.id).toMatch(/^post/);
    // At an angle, a body too wide for the lane at that heading meets it as well.
    expect(lane.walkPath(-1.5, -1, 1.5, 1)?.id).toMatch(/^post/); // 56°: 0.15 / cos 56° = 0.27 across the lane's 0.20
  });

  it('where it turns, the circle holds: standing, hovering and a climb in place are yaw-free', () => {
    expect(lane.standing(0, 0)?.id).toMatch(/^post/);
    expect(lane.hovering(0, 0, 0)?.id).toMatch(/^post/);
    expect(lane.airPath(0, 0, 0, 0, 0, 0.3)?.id).toMatch(/^post/);
  });

  it('the box reaches its half-length past both ends of the way (with its centre offset), never more', () => {
    const block: ManifestObstacle[] = [{ id: 'block', kind: 'box', center: [0, 0.5, 1.25], size: [0.4, 1, 0.1] }];
    const at = (offAlong: number) => new SolidField({ solids: block, eye: null }, { ...OBODIES, ground: { ...OBODIES.ground, box: { ...BOX, offAlong } } });
    // The way ends at z 1.0; the body reaches 0.2 past it (to 1.2) and the block starts at 1.2: touching, clear.
    expect(at(0).walkPath(0, 0, 0, 1)).toBeNull();
    // The body's centre 0.06 ahead of its anchor: it reaches 1.26, into the block.
    expect(at(0.06).walkPath(0, 0, 0, 1)?.id).toBe('block');
  });
});

// The quiet night's nap walk (2026-10-28): the box's corner (a nose ahead and a wing aside at once) is empty, so the
// box alone overstated the body; the way's body is the box and the reach circle together.
describe('a way meets a solid only where both the box and the reach do', () => {
  // Box 0.40 along × 0.30 across (half 0.20 × 0.15): its corner sits 0.25 from the anchor, but the poses reach 0.21.
  const BOX = { along: 0.2, across: 0.15, offAlong: 0, offAcross: 0, reach: 0.21 };
  // A post at the way's end corner: 0.022 into the box's corner, 0.018 beyond the reach.
  const corner: ManifestObstacle[] = [{ id: 'corner', kind: 'cylinder', base: [0.17, 0, 1.22], radiusM: 0.05, heightM: 2 }];
  const field = (box: typeof BOX | Omit<typeof BOX, 'reach'>) => new SolidField({ solids: corner, eye: null }, { ground: { r: 0.25, yMin: 0, yMax: 0.3, box }, air: null, takeOffRadius: 0.25 });
  it('a post at the box corner but beyond the reach is clear; without the reach the box alone meets it', () => {
    const { reach: _r, ...bare } = BOX;
    expect(field(bare).walkPath(0, 0, 0, 1)?.id).toBe('corner');
    expect(field(BOX).walkPath(0, 0, 0, 1)).toBeNull();
  });
  it('a post both meet is met: inside the reach and the box', () => {
    const near: ManifestObstacle[] = [{ id: 'near', kind: 'cylinder', base: [0.1, 0, 1.1], radiusM: 0.05, heightM: 2 }];
    expect(new SolidField({ solids: near, eye: null }, { ground: { r: 0.25, yMin: 0, yMax: 0.3, box: BOX }, air: null, takeOffRadius: 0.25 }).walkPath(0, 0, 0, 1)?.id).toBe('near');
  });
});

// Heading-aware bodies (2026-10-28), Lively N1 measured on savanna: a leg refused by a low solid was planned again from
// just over THAT solid (one height), and the legs that matter there also pass the branches higher up: it only drifted.
// Now the climb in place tries every height from the first need up to the top, and the leg flies level above it.
describe('a leg over a low wall and a higher bar climbs in place first', () => {
  it('both sides walled low, then barred higher: the first travel after the take-off is a cruise leg, not a drift (seeds 1..3)', () => {
    const solids: ManifestObstacle[] = [-1, 1].flatMap((side) => [
      { id: `wall${side}`, kind: 'box' as const, center: [side * 0.33, 0.225, 0] as [number, number, number], size: [0.06, 0.45, 1] as [number, number, number] },
      { id: `bar${side}`, kind: 'box' as const, center: [side * 0.46, 0.65, 0] as [number, number, number], size: [0.08, 0.1, 1] as [number, number, number] },
    ]);
    for (const seed of [1, 2, 3]) {
      const m = new CompanionMachine(flyerData((c) => { c.behaviour.fidgets = [] as typeof c.behaviour.fidgets; delete (c.behaviour as { walk?: unknown }).walk; }), HELD, seededRandom(seed), { lift: LIFT });
      m.setSolids(field(solids));
      m.start();
      const legs: string[] = [];
      for (let i = 0; i < 300 * FPS; i++) { m.step(1 / FPS); for (const l of m.takeLegs()) legs.push(l.kind); }
      expect(legs[0], `seed ${seed}: ${legs.join(', ')} | ${m.takeSolidNotes().slice(0, 4).join(' | ')}`).toBe('cruise');
    }
  });
});

// R7-3 (round 8, 2026-10-28): Hyper's walk from savanna's spawn gave up after 32 blocked goals, every one a drawn walk
// distance. Before it gives up, the planner tries the shortest whole-cycle walk (one cycle) in each direction.
describe('a walk with no room for a drawn distance takes the shortest whole-cycle walk before giving up', () => {
  // Walls with their inner faces 0.31 u either side: every drawn walk (0.3 to 0.8 u, two cycles or more) meets one with
  // the 0.12 u body; one cycle (about 0.16 u) fits.
  const walls: ManifestObstacle[] = [-1, 1].map((side) => ({ id: `wall${side}`, kind: 'box', center: [side * 0.36, 0.15, 0], size: [0.1, 0.3, 1.0] }));
  it('it walks one whole cycle, and stays clear of both walls', () => {
    const f = field(walls);
    for (const seed of [1, 2, 3]) {
      const m = new CompanionMachine(data(), HELD, seededRandom(seed), { lift: null });
      m.setSolids(f);
      m.start();
      m.setLife(false);
      m.direct({ kind: 'walk' });
      const plays: Play[] = [];
      let worst = 0;
      for (let i = 0; i < 12 * FPS; i++) { plays.push(...m.step(1 / FPS)); worst = Math.max(worst, Math.abs(m.placement.x)); }
      const notes = m.takeSolidNotes();
      expect(plays.some((p) => p.reason === 'walk'), `seed ${seed}: ${notes.join(' | ')}`).toBe(true);
      expect(notes.join(' | '), `seed ${seed}`).toMatch(/the shortest whole-cycle walk/);
      expect(worst + BODIES.ground.r, `seed ${seed}`).toBeLessThanOrEqual(0.31 + 1e-6);
    }
  });
});
