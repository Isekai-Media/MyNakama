/**
 * The walk blend on the skeleton (round 6 rank 2): walkBlend.ts's load and brake deltas put on the bones they name, as
 * authored (`node = clip × delta`, rotation on the right, translation in the node's own frame), each scaled by its
 * weight (slerp from identity, translation times the weight), on top of the pose the mixer wrote, and taken off again
 * before the next mixer update. No bone name is code: the data names them.
 */
import * as THREE from 'three';
import type { PoseDeltas } from './walkBlend.ts';

interface Driven { bone: THREE.Object3D; load: { q: THREE.Quaternion; t: THREE.Vector3 } | null; brake: { q: THREE.Quaternion; t: THREE.Vector3 } | null; savedQ: THREE.Quaternion; savedT: THREE.Vector3; applied: boolean }

const IDENTITY = new THREE.Quaternion(), q = new THREE.Quaternion(), t = new THREE.Vector3();

export class WalkBlendRig {
  private readonly driven: Driven[] = [];
  /** Bones the data names that the model does not have (skipped). */
  readonly missing: string[] = [];

  constructor(object: THREE.Object3D, poses: { load: PoseDeltas; brake: PoseDeltas }) {
    const byName = new Map<string, Driven>();
    for (const which of ['load', 'brake'] as const) {
      for (const [name, d] of Object.entries(poses[which])) {
        let entry = byName.get(name);
        if (!entry) {
          const bone = object.getObjectByName(name);
          if (!bone) { if (!this.missing.includes(name)) this.missing.push(name); continue; }
          entry = { bone, load: null, brake: null, savedQ: new THREE.Quaternion(), savedT: new THREE.Vector3(), applied: false };
          byName.set(name, entry);
        }
        entry[which] = {
          q: d.rotation ? new THREE.Quaternion(...d.rotation).normalize() : new THREE.Quaternion(),
          t: d.translation ? new THREE.Vector3(...d.translation) : new THREE.Vector3(),
        };
      }
    }
    this.driven = [...byName.values()];
  }

  /** Put the poses on at these weights (both 0: nothing is touched). */
  apply(w: { load: number; brake: number }): void {
    if (w.load === 0 && w.brake === 0) return;
    for (const d of this.driven) {
      d.savedQ.copy(d.bone.quaternion);
      d.savedT.copy(d.bone.position);
      d.applied = true;
      for (const [delta, weight] of [[d.load, w.load], [d.brake, w.brake]] as const) {
        if (!delta || weight === 0) continue;
        d.bone.quaternion.multiply(q.slerpQuaternions(IDENTITY, delta.q, weight));
        d.bone.position.add(t.copy(delta.t).multiplyScalar(weight));
      }
    }
  }

  /** Take the poses off (the clip's own pose comes back): before the mixer writes the next frame. */
  restore(): void {
    for (const d of this.driven) if (d.applied) { d.bone.quaternion.copy(d.savedQ); d.bone.position.copy(d.savedT); d.applied = false; }
  }
}
