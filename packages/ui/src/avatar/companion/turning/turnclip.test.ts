// A turn clip's net yaw (2026-10-15, option A): a clip that declares `turnDegrees` (creature.json clips[], written
// by Promote from the clip spec) carries the yaw on its Root while it plays; when it ends, the engine adds the yaw to the
// heading and keeps the Root (the pivot) where it stands, so the next clip starts facing the new way with no snap.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readCompanion, type CompanionData, type TurningSpec } from '../behaviour.ts';
import { CompanionActor, turnPivot } from '../actor.ts';
import { CompanionMachine, headingForYaw, seededRandom, type Play } from '../machine.ts';
import { TurnLayer } from './turnLayer.ts';
import { TurnRig } from './turnRig.ts';
import { FollowThrough } from './followThrough.ts';
import { followThroughFor } from './turnFeel.ts';

const FPS = 60;
// The turn-layers fixture (D3's shipped values).
const TURNING: TurningSpec = {
  layer: true, easeSeconds: 0.25,
  lean: { gain: 8, groundFraction: 0.5, maxGroundDeg: 8, groundBones: { Spine1: 0.5, Spine2: 0.5 }, airBones: { Root: 1 } },
  pitch: { degPerUnitPerSecond: 50, maxDeg: 12, bones: { Root: 1 } },
  head: { leadSeconds: 0.3, maxDeg: 30, bones: { Neck1: 0.3, Neck2: 0.3, Head: 0.4 } },
  spine: { leadSeconds: 0.15, maxDeg: 12, bones: { Spine1: 0.4, Spine2: 0.6 } },
  tail: { trailSeconds: 0.25, frequencyHz: 1.2, dampingRatio: 0.35, maxDeg: 35, bones: { Tail1: 0.2, Tail2: 0.25, Tail3: 0.25, Tail4: 0.3 } },
  steering: { turnDegPerSecond: 90, turnAccelDegPerSecond2: 240, minRadius: 0.15 },
};
const TURN = 3;
const PIVOT = { x: 0, z: -0.0388 }; // D3's Root sits 0.0388 u behind the model origin (prop.glb's rest pose)
const fades = { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 };
const card = (deg: number) => ({
  id: 'fixture', baseLoop: 'stand_idle',
  behaviour: { version: 1, rootBone: 'Root', fidgets: [{ clip: 'turn', weight: 1 }], gapSeconds: [2, 2], fades, interrupts: { follow: 'curious_tilt' }, interruptQueue: 1 },
  clips: [{ name: 'stand_idle', owns: [] }, { name: 'turn', owns: [], turnDegrees: deg }, { name: 'curious_tilt', owns: ['head'] }],
});
const HELD = new Map([['stand_idle', 4], ['turn', TURN], ['curious_tilt', 4]]);
const data = (deg: number): CompanionData => readCompanion(card(deg)).data!;
/** World offset of a heading-frame vector at heading h (the travel convention: forward (0, 1) points along (sin h, cos h)). */
const rot = (p: { x: number; z: number }, h: number) => ({ x: p.x * Math.cos(h) + p.z * Math.sin(h), z: -p.x * Math.sin(h) + p.z * Math.cos(h) });

describe('a turn clip\'s net yaw on the state machine', () => {
  for (const deg of [90, -90]) {
    it(`${deg > 0 ? 'left' : 'right'} ${Math.abs(deg)}: the heading gains ${deg} deg as the clip ends, the pivot stays put, the change is a pose-continuous cut`, () => {
      expect(data(deg).turns).toEqual({ turn: deg });
      const m = new CompanionMachine(data(deg), HELD, seededRandom(1), { heading: 0.3, pivot: PIVOT });
      const plays: Play[] = [m.start()];
      const frames: Array<{ t: number; heading: number; px: number; pz: number; handed: boolean }> = [];
      for (let f = 0; f < 20 * FPS; f++) {
        plays.push(...m.step(1 / FPS));
        const p = m.placement, w = rot(PIVOT, p.heading);
        frames.push({ t: (f + 1) / FPS, heading: p.heading, px: p.x + w.x, pz: p.z + w.z, handed: plays.some((q) => q.turned) });
      }
      const turn = plays.find((p) => p.clip === 'turn')!;
      const back = plays[plays.indexOf(turn) + 1]!;
      expect(back).toMatchObject({ clip: 'stand_idle', reason: 'return', fade: 0, atSeam: true });
      expect(back.turned).toBeCloseTo((deg * Math.PI) / 180, 12);
      expect(Math.abs(back.at - turn.at - TURN)).toBeLessThan(1 / FPS + 1e-9);
      // The engine never turns the body while the clip plays (the clip's Root does); it takes the yaw over at the end.
      for (const f of frames) {
        if (!f.handed) expect(f.heading).toBeCloseTo(0.3, 12);
        else expect(f.heading).toBeCloseTo(0.3 + (deg * Math.PI) / 180, 12);
      }
      // The pivot (Root) never moves in the world: the placement shifts by exactly the pivot's swing.
      for (const f of frames) { expect(f.px).toBeCloseTo(frames[0]!.px, 12); expect(f.pz).toBeCloseTo(frames[0]!.pz, 12); }
      // Without a pivot the placement does not move at all.
      const bare = new CompanionMachine(data(deg), HELD, seededRandom(1), { heading: 0.3 });
      bare.start();
      bare.step(20);
      expect([bare.placement.x, bare.placement.z]).toEqual([0, 0]);
    });
  }

  it('a clip without turnDegrees returns with its crossfade and no turn', () => {
    const plain = { ...card(0), clips: card(0).clips.map(({ turnDegrees: _, ...c }) => c) };
    const m = new CompanionMachine(readCompanion(plain).data!, HELD, seededRandom(1), { heading: 0.3, pivot: PIVOT });
    m.start();
    const plays = m.step(10);
    const back = plays[plays.findIndex((p) => p.clip === 'turn') + 1]!;
    expect(back).toMatchObject({ reason: 'return', fade: 0.3 });
    expect(back.turned).toBeUndefined();
    expect(m.placement.heading).toBeCloseTo(0.3, 12);
  });
});

describe('the turn layer skips the frame a turn clip hands its yaw over', () => {
  it('a skipped heading jump measures no turn rate and kicks no channel; an unskipped one would', () => {
    const sample = (heading: number) => ({ dt: 1 / FPS, x: 0, z: 0, y: 0, heading, headingAhead: heading, airborne: false });
    const a = new TurnLayer(TURNING, 13.8);
    a.update(sample(0));
    a.update(sample(0));
    a.skip();
    const pose = a.update(sample(Math.PI / 2));
    expect(a.measured.omega).toBe(0);
    expect(pose.tailYaw).toBe(0);
    expect(a.update(sample(Math.PI / 2)).tailYaw).toBe(0);
    const b = new TurnLayer(TURNING, 13.8);
    b.update(sample(0));
    b.update(sample(Math.PI / 2));
    expect(Math.abs(b.measured.omega)).toBeGreaterThan(50);
  });
});

describe('a turn clip on a real AnimationMixer', () => {
  it('the Root never jumps in the world, in place or in yaw, through the turn clip and the hand-over at its end', () => {
    const scene = new THREE.Object3D();
    const root = new THREE.Object3D();
    root.name = 'Root';
    root.position.set(PIVOT.x, 0.27, PIVOT.z);
    scene.add(root);
    scene.position.set(1, 0, 2);
    scene.rotation.y = 0.3;
    const yawTrack = (name: string, d: number, deg: number) => {
      const times: number[] = [], values: number[] = [], q = new THREE.Quaternion();
      for (let k = 0; k <= Math.round(d * 30); k++) {
        const t = Math.min(d, k / 30), u = t / d;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ((deg * Math.PI) / 180) * u * u * (3 - 2 * u));
        times.push(t); values.push(q.x, q.y, q.z, q.w);
      }
      return new THREE.AnimationClip(name, d, [new THREE.QuaternionKeyframeTrack('Root.quaternion', times, values)]);
    };
    const clips = [yawTrack('stand_idle', 4, 0), yawTrack('turn', TURN, 90), yawTrack('curious_tilt', 4, 0)];
    const byName = new Map(clips.map((c) => [c.name, c] as const));
    const d = data(90);
    const pivot = turnPivot(scene, byName, d, '+z');
    expect(pivot!.x).toBeCloseTo(PIVOT.x, 9);
    expect(pivot!.z).toBeCloseTo(PIVOT.z, 9);
    const machine = new CompanionMachine(d, HELD, seededRandom(1), { heading: headingForYaw(scene.rotation.y), pivot });
    const layer = new TurnLayer(TURNING, 13.8);
    const actor = new CompanionActor(new THREE.AnimationMixer(scene), byName, machine, () => undefined, { object: scene, forward: '+z', bounds: null },
      { layer, rig: new TurnRig(scene, TURNING, '+z'), headLead: TURNING.head.leadSeconds, followThrough: new FollowThrough(followThroughFor(TURNING)) });
    const fwd = new THREE.Vector3(), pos = new THREE.Vector3(), q = new THREE.Quaternion();
    let last: { x: number; z: number; yaw: number } | null = null;
    let turned = false;
    for (let f = 0; f < 15 * FPS; f++) {
      actor.update(1 / FPS);
      scene.updateMatrixWorld(true);
      root.getWorldPosition(pos);
      root.getWorldQuaternion(q);
      fwd.set(0, 0, 1).applyQuaternion(q);
      const now = { x: pos.x, z: pos.z, yaw: Math.atan2(fwd.x, fwd.z) };
      if (last) {
        expect(Math.hypot(now.x - last.x, now.z - last.z), `Root slid at frame ${f}`).toBeLessThan(1e-9);
        const dy = Math.abs(Math.atan2(Math.sin(now.yaw - last.yaw), Math.cos(now.yaw - last.yaw)));
        expect(dy, `Root yaw jumped at frame ${f}`).toBeLessThan((1.5 * 90 * Math.PI) / 180 / TURN / FPS + 1e-3);
      }
      if (Math.abs(scene.rotation.y - 0.3 - Math.PI / 2) < 1e-9) turned = true;
      // The hand-over is not a turn the body makes: the layer adds nothing (no tail swing, no head lead), every frame.
      expect(actor.turnPose!.tailYaw, `tail kicked at frame ${f}`).toBe(0);
      expect(actor.turnPose!.headYaw, `head kicked at frame ${f}`).toBe(0);
      last = now;
    }
    expect(turned).toBe(true);
  });
});
