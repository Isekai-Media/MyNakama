// Pin: a stalled frame must not fast-forward the companion.
// The overlay's first update after the model loads carries the WHOLE load time as its dt (12.5 s and 17.7 s measured on the
// real overlay, 363 s under a 20x CPU throttle), and any later stall (OBS hiding and showing the browser source, a GPU hitch)
// does the same. `CompanionActor.update(dt)` hands that dt to the machine and the mixer unclamped, so the machine plays
// several clips in ONE step: a take-off that is never drawn (the dragon appears already hovering, 0.52 u up, mid-air),
// a hover entered with its seam phase off, a lift that snaps in one frame. Cure shape: clamp the step in the actor (or the
// renderer) to a bounded dt, so a stall costs time, never state. Fails on the unclamped code; passes with any clamp <= 0.25 s.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CompanionActor, rootRise } from './actor.ts';
import { CompanionMachine, seededRandom } from './machine.ts';
import type { CompanionData } from './behaviour.ts';

const fades = { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 };
function lifted(name: string, d: number, y: (t: number) => number): THREE.AnimationClip {
  const times: number[] = [], values: number[] = [];
  for (let k = 0; k <= Math.round(d * 30); k++) { const t = Math.min(d, k / 30); times.push(t); values.push(0, 0.27 + y(t), 0); }
  return new THREE.AnimationClip(name, d, [new THREE.VectorKeyframeTrack('Root.position', times, values)]);
}
const s = (u: number) => u * u * (3 - 2 * u);

function rig(withFlight: boolean) {
  const scene = new THREE.Object3D();
  const root = new THREE.Object3D();
  root.name = 'Root';
  scene.add(root);
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.6)));
  const clips = [lifted('stand', 4, () => 0), lifted('tilt', 4, () => 0), lifted('stand_to_hover', 2, (t) => 0.52 * s(t / 2)), lifted('hover', 4, () => 0.52), lifted('hover_to_stand', 4, (t) => 0.52 * (1 - s(t / 4)))];
  const flight = {
    clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand' }, rootBone: 'Root', weight: 1000, airSeconds: [15, 15] as [number, number], hoverSeconds: [2, 2] as [number, number],
    legDistance: [0.4, 1] as [number, number], bounds: { x: [-1, 1] as [number, number], y: [0.3, 1] as [number, number], z: [-0.3, 0.3] as [number, number] },
    landBounds: { x: [-0.8, 0.8] as [number, number], z: [-0.25, 0.25] as [number, number] }, climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true,
    fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
  };
  const d: CompanionData = {
    id: 'fixture', baseLoop: 'stand', owns: {}, speeds: {},
    behaviour: { version: 1, fidgets: [{ clip: 'tilt', weight: 1 }], gapSeconds: [8, 8], fades, interrupts: { follow: 'tilt' }, interruptQueue: 1, ...(withFlight ? { flight } : {}) },
  };
  const byName = new Map(clips.map((c) => [c.name, c] as const));
  const machine = new CompanionMachine(d, new Map(clips.map((c) => [c.name, c.duration] as const)), seededRandom(4), { heading: 0, lift: withFlight ? rootRise(byName.get('stand_to_hover'), 'Root') : null });
  const plays: string[] = [];
  const actor = new CompanionActor(new THREE.AnimationMixer(scene), byName, machine, (_l, m) => { if (/→/.test(m)) plays.push(m); }, { object: scene, forward: '+z', bounds: null });
  plays.length = 0; // the start play
  return { actor, machine, root, plays };
}

describe('a stalled frame never fast-forwards the companion (renderer dt is unclamped)', () => {
  it('one 12.5 s update (the real model-load stall) plays at most one clip, so nothing is skipped', () => {
    const { actor, plays } = rig(false);
    actor.update(12.5);
    // Unclamped: the fidget (at the 8 s seam) AND its return (at 12 s) are both played inside this one step.
    expect(plays.length, plays.join(' | ')).toBeLessThanOrEqual(1);
  });

  it('flight: one 12.5 s update from standing does not leave the dragon already hovering, with its take-off never drawn', () => {
    const { actor, machine, root, plays } = rig(true);
    actor.update(12.5);
    // Unclamped: take-off drawn at the 8 s seam and over at 9.5 s, hover from 9.5 s: both Plays land in one step,
    // so the crossfade into the lift is never on screen and the Root is already 0.52 u up.
    expect(machine.state.mode, plays.join(' | ')).not.toBe('hover');
    expect(root.position.y).toBeLessThan(0.27 + 0.05);
  });

  it('control (green today): the same assertions hold for a clamped 0.25 s step, so the cure is a bounded dt and nothing else', () => {
    const a = rig(false);
    a.actor.update(0.25);
    expect(a.plays.length).toBeLessThanOrEqual(1);
    const b = rig(true);
    b.actor.update(0.25);
    expect(b.machine.state.mode).not.toBe('hover');
    expect(b.root.position.y).toBeLessThan(0.27 + 0.05);
  });
});
