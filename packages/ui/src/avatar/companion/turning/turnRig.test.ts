import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { TurnRig } from './turnRig.ts';
import { ZERO_POSE } from './turnLayer.ts';
import type { TurningSpec } from '../behaviour.ts';

it('preserves residual yaw * forward(-roll) * left(-pitch) and restores without accumulation', () => {
  const spec: TurningSpec = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8')).behaviour.turning;
  const object = new THREE.Object3D(), bone = new THREE.Object3D(); bone.name = 'test'; object.add(bone);
  const mapped: TurningSpec = { ...spec, lean: { ...spec.lean, airBones: { test: 1 } }, pitch: { ...spec.pitch, bones: { test: 1 } }, spine: { ...spec.spine, bones: { test: 1 } } };
  const rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, -0.23, 0.34)); bone.quaternion.copy(rest);
  const rig = new TurnRig(object, mapped, '+z');
  const pose = { ...ZERO_POSE, air: 1, roll: 0.3, pitch: 0.2, spineYaw: 0.1 };
  const q = (axis: number[], angle: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), angle);
  const expected = q([0, 1, 0], 0.1).multiply(q([0, 0, 1], -0.3)).multiply(q([1, 0, 0], -0.2)).multiply(rest);
  const carrierOrder = q([0, 1, 0], 0.1).multiply(q([1, 0, 0], -0.2)).multiply(q([0, 0, 1], -0.3)).multiply(rest);
  expect(expected.angleTo(carrierOrder)).toBeGreaterThan(0.01);
  for (let i = 0; i < 50; i++) {
    rig.apply(pose); expect(bone.quaternion.angleTo(expected)).toBeLessThan(1e-7);
    rig.restore(); expect(bone.quaternion.toArray()).toEqual(rest.toArray());
  }
});

// The follow-through (followThrough.ts) on the bones (ruling R-D, 2026-11-02): its yaw adds to the head, tail and wing-tip
// yaw, its pitch turns the same bones by the same shares about the model's left axis; no other bone moves.
it('the follow-through turns only the head, tail and wing-tip bones, by their shares, and restores exactly', () => {
  const spec: TurningSpec = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8')).behaviour.turning;
  const object = new THREE.Object3D();
  const make = (name: string) => { const b = new THREE.Object3D(); b.name = name; object.add(b); b.quaternion.setFromEuler(new THREE.Euler(0.05, 0.1, -0.02)); return b; };
  const head = make('h'), tail = make('t'), tip = make('w'), foot = make('foot'), spine = make('s');
  const mapped: TurningSpec = {
    ...spec,
    head: { ...spec.head, bones: { h: 0.5 } }, tail: { ...spec.tail, bones: { t: 1 } }, spine: { ...spec.spine, bones: { s: 1 } },
    wingTips: { ...spec.wingTips!, bones: { w: 1 } }, lean: { ...spec.lean, groundBones: { s: 1 }, airBones: {} }, pitch: { ...spec.pitch, bones: {} },
  };
  const rig = new TurnRig(object, mapped, '+z');
  const before = [head, tail, tip, foot, spine].map((b) => b.quaternion.clone());
  const ft = { headYaw: 0.1, headPitch: -0.2, tailYaw: 0.05, tailPitch: 0.3, wingTipYaw: 0.02, wingTipPitch: -0.04 };
  const q = (axis: number[], angle: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), angle);
  const expect3 = (b: THREE.Object3D, rest: THREE.Quaternion, yaw: number, pitch: number) =>
    expect(b.quaternion.angleTo(q([0, 1, 0], yaw).multiply(q([1, 0, 0], -pitch)).multiply(rest))).toBeLessThan(1e-7);
  for (let i = 0; i < 20; i++) {
    rig.apply(ZERO_POSE, ft);
    expect3(head, before[0]!, 0.5 * 0.1, 0.5 * -0.2);
    expect3(tail, before[1]!, 0.05, 0.3);
    expect3(tip, before[2]!, 0.02, -0.04);
    expect(foot.quaternion.toArray()).toEqual(before[3]!.toArray()); // no foot channel exists
    expect(spine.quaternion.toArray()).toEqual(before[4]!.toArray()); // nor a body one
    expect(rig.yawOn('h', ZERO_POSE, ft)).toBeCloseTo(0.05, 12); // the gaze shares the follow-through's yaw in its limits
    rig.restore();
    [head, tail, tip, foot, spine].forEach((b, n) => expect(b.quaternion.toArray()).toEqual(before[n]!.toArray()));
  }
  rig.apply(ZERO_POSE); // without one, nothing moves
  [head, tail, tip, foot, spine].forEach((b, n) => expect(b.quaternion.toArray()).toEqual(before[n]!.toArray()));
});
