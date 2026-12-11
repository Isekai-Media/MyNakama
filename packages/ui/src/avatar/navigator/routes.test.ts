// The route planner: a shortest route over the surface model from moves the companion has: walk along a
// surface, step up or down a small height, walk off a drop edge onto what lies below, or a short flight when the stage
// has room (and around the air objects). Pure; model units around the anchor.
import { describe, it, expect } from 'vitest';
import { planRoute, type NavSurface, type NavAbilities } from './routes.ts';

const S = (id: string, kind: NavSurface['kind'], y: number, x: [number, number], edges: Partial<NavSurface['edges']> = {}, z: [number, number] = [-0.3, 0.3]): NavSurface =>
  ({ id, kind, y, x, z, edges: { xMin: 'drop', xMax: 'drop', zNear: 'drop', zFar: 'drop', ...edges } });
const ground = S('ground', 'ground', 0, [-6, 6], { xMin: 'wall', xMax: 'wall', zNear: 'wall', zFar: 'wall' });
const ABLE: NavAbilities = {
  walk: true, stepMax: 0.35, halfLength: 0.5,
  flight: { ok: true, topY: 6, hoverTop: 1.6, hoverBottom: 0.4, radius: 0.7 },
  airObjects: [],
};
const kinds = (r: ReturnType<typeof planRoute>) => (r.ok ? r.moves.map((m) => m.kind) : r.reason);

describe('planRoute', () => {
  it('on the same surface: one walk to the point', () => {
    const r = planRoute([ground], { surface: 'ground', x: -2, z: 0 }, { surface: 'ground', x: 3 }, ABLE);
    expect(r).toEqual({ ok: true, moves: [{ kind: 'walk', surface: 'ground', toX: 3 }] });
  });

  it('a low perch: a step up from the ground at its near open edge, then a walk on it', () => {
    const rock = S('rock', 'perch', 0.3, [1, 2]);
    const r = planRoute([ground, rock], { surface: 'ground', x: -1, z: 0 }, { surface: 'rock', x: 1.5 }, ABLE);
    expect(kinds(r)).toEqual(['walk', 'step']);
    expect(r.ok && r.moves[0]).toMatchObject({ kind: 'walk', surface: 'ground', toX: 1 });
    expect(r.ok && r.moves[1]).toMatchObject({ kind: 'step', from: 'ground', to: 'rock', toX: 1.5 });
  });

  it('A2: a target with a cruise is reached by a flight only, at that level or higher, never under the top it leaves', () => {
    const win = S('window:a', 'ledge', 3, [-2, 1]);
    // Without a cruise the way down is a drop (above); asked a cruise, it flies there instead, at that level.
    const r = planRoute([ground, win], { surface: 'window:a', x: 0, z: 0 }, { surface: 'ground', x: 4, z: 0.2, cruise: 3.6 }, ABLE);
    expect(kinds(r)).toEqual(['fly']);
    expect(r.ok && r.moves[0]).toMatchObject({ kind: 'fly', from: 'window:a', to: 'ground', toX: 4, toZ: 0.2, cruise: 3.6 });
    // A cruise under the ledge it leaves is held at the ledge (down in place would go through what holds it up).
    const low = planRoute([ground, win], { surface: 'window:a', x: 0, z: 0 }, { surface: 'ground', x: 4, cruise: 1 }, ABLE);
    expect(low.ok && low.moves[0]).toMatchObject({ kind: 'fly', cruise: 3 });
    // Over the stage's top (topY - hoverTop = 4.4) it is held there.
    const high = planRoute([ground, win], { surface: 'window:a', x: 0, z: 0 }, { surface: 'ground', x: 4, cruise: 9 }, ABLE);
    expect(high.ok && high.moves[0]).toMatchObject({ kind: 'fly', cruise: 4.4 });
  });

  it('a high ledge: a short flight up; back down: a walk off its drop edge and a fall to the ground', () => {
    const win = S('window:a', 'ledge', 3, [-2, 1]);
    const up = planRoute([ground, win], { surface: 'ground', x: 4, z: 0 }, { surface: 'window:a', x: 0 }, ABLE);
    expect(kinds(up)).toEqual(['fly']);
    expect(up.ok && up.moves[0]).toMatchObject({ kind: 'fly', from: 'ground', to: 'window:a', toX: 0 });
    const down = planRoute([ground, win], { surface: 'window:a', x: 0, z: 0 }, { surface: 'ground', x: 4 }, ABLE);
    expect(kinds(down)).toEqual(['walk', 'drop', 'walk']);
    expect(down.ok && down.moves[1]).toMatchObject({ kind: 'drop', from: 'window:a', to: 'ground', side: 'xMax', edgeX: 1 });
  });

  it('no flight room: the high ledge is out of reach, with the reason; down still works (it walks off)', () => {
    const win = S('window:a', 'ledge', 3, [-2, 1]);
    const noFly: NavAbilities = { ...ABLE, flight: { ok: false, reason: 'the stage has no room to hover' } };
    const up = planRoute([ground, win], { surface: 'ground', x: 4, z: 0 }, { surface: 'window:a', x: 0 }, noFly);
    expect(up.ok).toBe(false);
    expect(!up.ok && up.reason).toMatch(/no room to hover/);
    expect(kinds(planRoute([ground, win], { surface: 'window:a', x: 0, z: 0 }, { surface: 'ground', x: 4 }, noFly))).toEqual(['walk', 'drop', 'walk']);
  });

  it('a ledge too high for the hover pose under the stage top: refused, with the reason', () => {
    const win = S('window:a', 'ledge', 5, [-2, 1]);
    const r = planRoute([ground, win], { surface: 'ground', x: 4, z: 0 }, { surface: 'window:a', x: 0 }, ABLE);
    expect(!r.ok && r.reason).toMatch(/room/);
  });

  it('flights go around the air objects: higher when the direct path is blocked; refused when every path is', () => {
    const branch = S('branch', 'ledge', 1.2, [-2, -1]);
    const cloud = { id: 'cloud', x: 0, y: 2.0, z: 0, r: 0.3 };
    const r = planRoute([ground, branch], { surface: 'ground', x: 2, z: 0 }, { surface: 'branch', x: -1.5 }, { ...ABLE, airObjects: [cloud] });
    expect(kinds(r)).toEqual(['fly']);
    const cruise = r.ok && r.moves[0]!.kind === 'fly' ? r.moves[0]!.cruise : NaN;
    expect(cruise).toBeGreaterThan(1.2); // over the cloud, not through it
    const wall = { id: 'canopy', x: -1.5, y: 2.5, z: 0, r: 2.6 };
    const blocked = planRoute([ground, branch], { surface: 'ground', x: 2, z: 0 }, { surface: 'branch', x: -1.5 }, { ...ABLE, airObjects: [wall] });
    expect(!blocked.ok && blocked.reason).toMatch(/air object/);
  });

  it('a wall edge is never walked off, and a step up a wall is never taken', () => {
    const shelf = S('shelf', 'ledge', 0.3, [1, 3], { xMin: 'wall', xMax: 'wall' });
    const r = planRoute([ground, shelf], { surface: 'ground', x: -1, z: 0 }, { surface: 'shelf', x: 2 }, ABLE);
    expect(kinds(r)).toEqual(['fly']); // no open side to step up from
  });
});
