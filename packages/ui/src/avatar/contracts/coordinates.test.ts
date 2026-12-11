// One coordinate contract for the engine and the clip studio (2026-10-28; the table is the coordinates contract, kept
// outside this repo). The engine's pins of the ENGINE and SCREEN rows, on the real D3: +Z is toward the camera (the
// creature at heading 0 faces it), +X is the viewer's right, heading is radians in the actor and yaw degrees in the
// contracts, near (larger z) draws larger, flightDepth is [far, near], a manifest's metres are units times metresPerUnit,
// and the screen's +y is down. A row found wrong is reported with its evidence; this file never edits the node.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SPACE_PIN, yawToVector } from './space.ts';
import { d3Card } from '../stage/testkit/d3.ts';

describe('the coordinate contract: the engine and screen rows (Nakama Coordinates)', () => {
  it('the contract states the frame: +Y up, +Z toward the camera, metres, the screen +y down', () => {
    expect(SPACE_PIN.screen).toMatch(/\+y down/);
    expect(yawToVector(0)).toEqual([0, 0, 1]); // yaw 0 faces +Z
  });

  it('yawToVector(90) is +X (degrees in the contracts, counter-clockwise from above, 0 facing +Z)', () => {
    const [x, y, z] = yawToVector(90);
    expect(x).toBeCloseTo(1, 12);
    expect(y).toBe(0);
    expect(z).toBeCloseTo(0, 12);
  });

  it('flightDepth is written [far, near]: far is the smaller z (D3 Hyper)', () => {
    const d = d3Card().behaviour.director.energy.hyper.flightDepth as [number, number];
    expect(d[0]).toBeLessThan(d[1]);
  });
});

// J1a body rows (ruled 2026-10-28): the gaze's head signs remain a separate contract.
import { TurnRig } from '../companion/turning/turnRig.ts';
import { ZERO_POSE } from '../companion/turning/turnLayer.ts';
import type { TurningSpec } from '../companion/behaviour.ts';

describe('body roll and pitch use the TurnLayer sense', () => {
  const spec = d3Card().behaviour.turning as TurningSpec;
  const fixture = (heading: number) => {
    const placed = new THREE.Object3D(), bone = new THREE.Object3D();
    placed.rotation.y = heading; bone.name = 'body-sign'; placed.add(bone);
    const rig = new TurnRig(placed, { ...spec, lean: { ...spec.lean, airBones: { 'body-sign': 1 } }, pitch: { ...spec.pitch, bones: { 'body-sign': 1 } } }, '+z');
    return { placed, bone, rig };
  };
  it.each([0, Math.PI / 2])('+roll tilts body-up toward its own left, into +yaw, at heading %f', (heading) => {
    const { placed, bone, rig } = fixture(heading);
    rig.apply({ ...ZERO_POSE, air: 1, roll: 0.2 }); placed.updateMatrixWorld(true);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(bone.matrixWorld);
    const left = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    expect(up.dot(left)).toBeCloseTo(Math.sin(0.2), 10);
    expect(placed.rotation.y).toBe(heading);
  });
  it.each([0, Math.PI / 2])('+pitch raises the nose at heading %f', (heading) => {
    const { placed, bone, rig } = fixture(heading);
    rig.apply({ ...ZERO_POSE, air: 1, pitch: 0.2 }); placed.updateMatrixWorld(true);
    const nose = new THREE.Vector3(0, 0, 1).transformDirection(bone.matrixWorld);
    expect(nose.y).toBeCloseTo(Math.sin(0.2), 10);
    expect(placed.rotation.y).toBe(heading);
  });
});
