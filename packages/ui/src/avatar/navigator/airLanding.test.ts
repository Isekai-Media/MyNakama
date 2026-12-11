import { describe, expect, it, vi } from 'vitest';
import { Navigator, type NavHost } from './navigator.ts';
import { SolidField } from '../companion/solids.ts';
import type { CompanionActor } from '../companion/actor.ts';
import type { Surface } from '../contracts/surface.ts';
import type { StageFrame } from '../stage/space/frame.ts';
import type { AirBrake } from '../companion/machine.ts';

function fixture(blocked = false) {
  const common = { source: 'manifest', allows: ['stand', 'land'], edges: { xMin: 'wall', xMax: 'wall', zFar: 'wall', zNear: 'wall' } } as const;
  const surfaces: Surface[] = [
    { ...common, allows: [...common.allows], id: 'ground', kind: 'ground', y: 0, x: [-3, 3], z: [-1, 1] },
    { ...common, allows: [...common.allows], id: 'top', kind: 'perch', y: 1, x: [-1, 1], z: [-0.5, 0.5] },
  ];
  const field = new SolidField({ eye: null, solids: [{ id: 'box', kind: 'box', center: [0, blocked ? 2 : 0.5, 0], size: blocked ? [6, 4, 2] : [2, 1, 1] }] }, {
    ground: { r: 0.1, yMin: 0, yMax: 0.3 }, air: { r: 0.2, yMin: 0.2, yMax: 0.6 }, takeOffRadius: 0.25,
  });
  const actor = {
    data: { metresPerUnit: 1 }, metrics: () => ({ length: 0.3, air: { lift: 0.2 } }),
    solidField: field, standHeight: 0, maneuverState: null, lifeOn: true, state: { flying: true },
    setLife: vi.fn(), setStandHeight: vi.fn(), takeAltitude: () => 1,
  };
  const host: NavHost = {
    actor: actor as unknown as CompanionActor, surfaces, standingOn: 'ground', world: null,
    frame: { visible: { width: 6, height: 4 }, flight: { bounds: { x: [-3, 3], y: [0.2, 4], z: [-1, 1] }, landBounds: { x: [-3, 3], z: [-1, 1] } } } as StageFrame,
    heightOn: (id) => surfaces.find((s) => s.id === id)!.y,
    setStanding: vi.fn(), setBounds: vi.fn(), log: vi.fn(),
  };
  const brake: AirBrake = { from: { x: 0, y: 1.3, z: 0, heading: Math.PI / 2, moving: true }, x: 0.04, z: 0, seconds: 0.25 };
  return { nav: new Navigator(host), host, actor, brake };
}

describe('the stage owns an event landing', () => {
  it('chooses the clear top under the flight instead of descending through its box to the ground', () => {
    const { nav, host, actor, brake } = fixture();
    expect(nav.landForReaction(brake)).toEqual({ x: 0.04, z: 0, land: 1 });
    expect(nav.busy).toBe(true); expect(nav.controlsHeight).toBe(true);
    nav.update(0.1); expect(host.setStanding).not.toHaveBeenCalled();
    actor.state.flying = false;
    nav.update(0.1);
    expect(actor.setStandHeight).toHaveBeenCalledWith(1);
    expect(host.setStanding).toHaveBeenCalledWith('top');
    expect(nav.busy).toBe(false); expect(nav.controlsHeight).toBe(false);
    expect(actor.setLife).toHaveBeenLastCalledWith(true);
  });
  it('cannot reserve a brake through a solid and leaves the existing route alone', () => {
    const { nav, host, actor, brake } = fixture(true);
    expect(nav.landForReaction(brake)).toBeNull();
    expect(nav.busy).toBe(false);
    expect(actor.setLife).not.toHaveBeenCalled(); expect(host.setStanding).not.toHaveBeenCalled();
  });
  it('can return to a top outside the ground flight area without extending the existing excursion', () => {
    const { nav, host, actor, brake } = fixture();
    host.frame!.walk = { x: [-3, 3], z: [-1, 1] };
    host.frame!.flight!.bounds.x = [-0.5, 0.5];
    host.frame!.flight!.landBounds.x = [-0.5, 0.5];
    actor.standHeight = 1;
    expect(nav.landForReaction({ ...brake, from: { ...brake.from, x: 0.7, y: 0 }, x: 0.7 })).toEqual({ x: 0.7, z: 0, land: 0 });
    expect(nav.busy).toBe(true);
  });
  it('cannot brake outside the stage or take height ownership from a maneuver', () => {
    const { nav, actor, brake } = fixture();
    expect(nav.landForReaction({ ...brake, x: 4 })).toBeNull();
    (actor as { maneuverState: unknown }).maneuverState = { phase: 'clip' };
    expect(nav.landForReaction(brake)).toBeNull();
    expect(actor.setLife).not.toHaveBeenCalled();
  });
});
