// Round 6, R5-1 and R5-2 (chain r2): a directed flight refused for "no room to take off here" walks to a clear take-off
// spot first, as the life's drawn flight does; a directed walk or flight that cannot happen says why, never silently.
import { describe, it, expect } from 'vitest';
import { FLYER_HELD, FLYER_LIFT, flyerData } from './testkit/flyer.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { SolidField, type SolidBodies } from './solids.ts';
import type { ManifestObstacle } from '../contracts/obstacle.ts';

const FPS = 30;
const BODIES: SolidBodies = { ground: { r: 0.12, yMin: 0, yMax: 0.3 }, air: { r: 0.18, yMin: 0.4, yMax: 0.85 }, takeOffRadius: 0.2 };
/** A leaning trunk over the spot it stands on: clear for the standing body, in the way of the take-off column. */
const OVERHANG: ManifestObstacle = { id: 'trunk_high', kind: 'box', center: [0, 0.6, 0], size: [0.4, 0.2, 0.6] };
/** The same overhang across the whole landing area: nowhere to take off from. */
const ROOF: ManifestObstacle = { id: 'canopy', kind: 'box', center: [0, 0.6, 0], size: [2.4, 0.2, 0.8] };

function directed(solids: ManifestObstacle[], seed = 1) {
  const f = new SolidField({ solids, eye: null }, BODIES);
  const m = new CompanionMachine(flyerData(), FLYER_HELD, seededRandom(seed), { lift: FLYER_LIFT });
  m.setSolids(f);
  m.setLife(false);
  m.start();
  return { m, f };
}
function run(m: CompanionMachine, seconds: number, each?: (p: Play[]) => void) {
  for (let i = 0; i < seconds * FPS; i++) { const plays = m.step(1 / FPS); each?.(plays); }
}

describe('R5-1: a directed flight under an overhang walks out to take off', () => {
  it('walks to a clear take-off spot, then takes off there (seeds 1..4)', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { m, f } = directed([OVERHANG], seed);
      m.direct({ kind: 'fly' });
      const order: string[] = [];
      let column: string | null = 'never took off';
      run(m, 40, (ps) => {
        for (const p of ps) {
          if (p.reason === 'walk' || p.reason === 'takeoff') order.push(p.reason);
          if (p.reason === 'takeoff') { const at = m.placement; column = f.column(at.x, at.z, 0)?.id ?? null; }
        }
      });
      expect(order.slice(0, 2), `seed ${seed}`).toEqual(['walk', 'takeoff']);
      expect(column, `seed ${seed}`).toBeNull();
      expect(m.takeSolidNotes().join('\n'), `seed ${seed}`).toMatch(/flight: walks to a clear take-off spot first/);
    }
  });
  it('with no clear spot within reach it stays on the ground, says so, and the directive is not left pending', () => {
    const { m } = directed([ROOF]);
    m.direct({ kind: 'fly' });
    const reasons: string[] = [];
    run(m, 30, (ps) => reasons.push(...ps.map((p) => p.reason)));
    expect(reasons).not.toContain('takeoff');
    expect(m.takeSolidNotes().join('\n')).toMatch(/fly: no room to take off here \(inside 'canopy'\); no clear take-off spot within reach/);
    expect(m.pendingDirective).toBe(false);
    expect(m.idle).toBe(true);
  });
});

describe('R5-2: a directed walk that cannot go says why', () => {
  it('no walk fits the bounds: the refusal is a line, not a silence', () => {
    const { m } = directed([]);
    m.setBounds({ walk: { x: [-0.01, 0.01], z: [-0.01, 0.01] }, flight: null });
    m.direct({ kind: 'walk' });
    const reasons: string[] = [];
    run(m, 20, (ps) => reasons.push(...ps.map((p) => p.reason)));
    expect(reasons).not.toContain('walk');
    expect(m.takeSolidNotes().join('\n')).toMatch(/walk: the directed walk is dropped: no walk of the drawn distance fits the walk bounds/);
  });
  it('a roam right after a walk under a tempo is dropped with a line', () => {
    const { m } = directed([]);
    m.setTempo({ walkWeight: 1 } as never);
    m.direct({ kind: 'walkTo', x: 0.5, z: 0 });
    run(m, 20);
    m.takeSolidNotes();
    m.direct({ kind: 'walk' });
    const reasons: string[] = [];
    run(m, 20, (ps) => reasons.push(...ps.map((p) => p.reason)));
    expect(reasons).not.toContain('walk');
    expect(m.takeSolidNotes().join('\n')).toMatch(/walk: the directed walk is dropped: it walked last \(the tempo never repeats a clip\)/);
  });
});

describe('R5-3, the life: parked outside the landing area by a walk, it walks back in before its next air decision', () => {
  it('the first decision after the walk that parked it can be the walk back to a take-off spot (a flight-heavy tempo takes it on every seed)', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const m = new CompanionMachine(flyerData(), FLYER_HELD, seededRandom(seed), { lift: FLYER_LIFT });
      m.setLife(false);
      m.start();
      // A stage whose walk reaches wider than its landing area (savanna: x 1.98 against +-1.47).
      m.setBounds({ walk: { x: [-0.8, 0.8], z: [-0.25, 0.25] }, flight: { bounds: { x: [-1, 1], y: [0.3, 1.0], z: [-0.3, 0.3] }, landBounds: { x: [-0.4, 0.4], z: [-0.25, 0.25] } } });
      m.direct({ kind: 'walkTo', x: 0.7, z: 0 });
      run(m, 15);
      expect(Math.abs(m.placement.x), `seed ${seed}: parked outside`).toBeGreaterThan(0.4);
      m.takeSolidNotes();
      m.setTempo({ flightWeight: 1000 } as never);
      m.setLife(true);
      const order: string[] = [];
      let tookOffAt: number | null = null;
      run(m, 40, (ps) => { for (const p of ps) { if (p.reason !== 'return') order.push(p.reason); if (p.reason === 'takeoff' && tookOffAt === null) tookOffAt = m.placement.x; } });
      expect(order.slice(0, 2), `seed ${seed}: ${order.slice(0, 4).join(', ')}`).toEqual(['walk', 'takeoff']);
      expect(Math.abs(tookOffAt!), `seed ${seed}`).toBeLessThanOrEqual(0.4 + 1e-9);
    }
  });
});

describe('round 7, review item 3 + R6-1: one intention into the launch (never a one-cycle walk cut into the take-off)', () => {
  /** A thin overhang just beside where it stands: the nearest clear take-off spot is under one stride away. */
  const SLIVER: ManifestObstacle = { id: 'branch_tip', kind: 'box', center: [0.22, 0.6, 0], size: [0.06, 0.2, 0.6] };
  it('a take-off walk is at least two whole cycles (a readable approach), and the take-off column is clear at its end (seeds 1..4)', () => {
    const cycle = FLYER_HELD.get('walk_forward')!;
    for (const seed of [1, 2, 3, 4]) {
      const { m, f } = directed([SLIVER], seed);
      m.direct({ kind: 'fly' });
      let walkAt: number | null = null, offAt: number | null = null, t = 0, column: string | null = 'never';
      run(m, 30, (ps) => {
        t += 1 / FPS;
        for (const p of ps) {
          if (p.reason === 'walk' && walkAt === null) walkAt = t;
          if (p.reason === 'takeoff' && offAt === null) { offAt = t; const at = m.placement; column = f.column(at.x, at.z, 0)?.id ?? null; }
        }
      });
      expect(walkAt, `seed ${seed}: it walks out`).not.toBeNull();
      expect(offAt, `seed ${seed}: it takes off`).not.toBeNull();
      expect(offAt! - walkAt!, `seed ${seed}: the walk lasts two cycles at least`).toBeGreaterThanOrEqual(2 * cycle - 0.05);
      expect(column, `seed ${seed}`).toBeNull();
    }
  });
});
