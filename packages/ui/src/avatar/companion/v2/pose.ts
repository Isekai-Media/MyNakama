/**
 * The rest pose and a turn on top of the clip (the authoring pipeline's `restW` and `addTurn`, kit.js 179–183). The rest is read once,
 * before any clip plays, in the body's own axes (x left, y up, z nose): the authoring pipeline reads it with the model unturned at the
 * origin; here the object may already be placed, so each joint's rest is taken relative to the object itself.
 * `addTurn(joint, axis, degrees)` turns a joint about a BODY axis, on top of whatever the clip wrote this frame (the mixer
 * writes every keyed joint again next frame, so a turn lasts one frame).
 */
import * as THREE from 'three';

export const D2R = Math.PI / 180;
export type BodyAxis = 'x' | 'y' | 'z';
const AX: Record<BodyAxis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const tq = new THREE.Quaternion(), tq2 = new THREE.Quaternion(), objQ = new THREE.Quaternion();

export class Pose {
  /** Every joint of the model, by name. */
  readonly bones: Record<string, THREE.Bone> = {};
  /** Each joint's rest rotation in body axes. */
  private readonly rest: Record<string, THREE.Quaternion> = {};

  constructor(readonly object: THREE.Object3D) {
    object.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone; });
    object.updateMatrixWorld(true);
    object.getWorldQuaternion(objQ).invert();
    for (const n in this.bones) this.rest[n] = this.bones[n]!.getWorldQuaternion(new THREE.Quaternion()).premultiply(objQ);
  }

  has(name: string): boolean { return name in this.bones; }

  /** A turn of `deg` degrees about a body axis, on top of the clip's pose this frame. Unknown joints are skipped. */
  addTurn(name: string, axis: BodyAxis, deg: number): void {
    const b = this.bones[name], w = this.rest[name];
    if (!b || !w) return;
    tq.setFromAxisAngle(AX[axis], deg * D2R);
    b.quaternion.multiply(tq2.copy(w).invert().multiply(tq).multiply(w));
  }
}
