/**
 * Test-only: a small walking, flying fixture companion for the pure core (no model): the card, the clips it holds and
 * a reader. The solids and travel tests share it. Never imported by app code.
 */
import { readCompanion, type CompanionData } from '../behaviour.ts';

export const walkSpec = { clip: 'walk_forward', weight: 3, distance: [0.3, 0.8], bounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] }, forward: '+z', turnDegPerSecond: 90, settleFacing: true, fades: { start: 0.3, stop: 0.3 } };
export const flightSpec = {
  clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand', fly: 'fly_forward' }, rootBone: 'Root', weight: 3,
  airSeconds: [8, 14], hoverSeconds: [1, 3], legDistance: [0.4, 1.0],
  bounds: { x: [-1, 1], y: [0.3, 1.0], z: [-0.3, 0.3] }, landBounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] },
  climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true,
  fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
};
export const flyerCard = {
  id: 'fixture', baseLoop: 'stand_idle', clips: [],
  behaviour: { version: 1, gapSeconds: [2, 5], interruptQueue: 1, fidgets: [{ clip: 'curious_tilt', weight: 1 }, { clip: 'look_around', weight: 1 }], fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 }, interrupts: { follow: 'curious_tilt' }, walk: walkSpec, flight: flightSpec },
  speeds: { walk_forward: { groundSpeedUnitsPerSecond: 0.24, strideUnits: 0.16 }, fly_forward: { groundSpeedUnitsPerSecond: 0.6 } },
};
export const FLYER_HELD = new Map([['stand_idle', 4], ['curious_tilt', 4], ['look_around', 4], ['walk_forward', 2 / 3], ['stand_to_hover', 1.5], ['hover', 3], ['fly_forward', 0.5], ['hover_to_stand', 1.2]]);
export const FLYER_LIFT = 0.52;
export const flyerData = (edit: (c: typeof flyerCard) => void = () => undefined): CompanionData => {
  const c = structuredClone(flyerCard);
  edit(c);
  return readCompanion(c).data!;
};
