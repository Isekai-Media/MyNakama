/**
 * The look-at layer on the skeleton: the solver's (gazeSolver.ts) offsets put on the bones the species' `behaviour.lookAt`
 * names, ADDITIVELY on top of the clip's pose and the turn layer's lead, about MODEL axes through each bone's pivot (as
 * turnRig.ts does: no rig convention assumed, no bone name in code), and taken off again before the next mixer update.
 * Runs only on drawn frames (the actor's update), after the turn layer, and is restored before it.
 */
import * as THREE from 'three';
import type { CompanionData, WalkSpec } from '../companion/behaviour.ts';
import { GazeSolver, resolveGazeRig, type GazeAim, type GazeOut, type GazeRig } from './gazeSolver.ts';

/** The head tilt (roll) when spoken to, degrees; the head's own roll limits clamp it. */
const SPOKEN_TILT_DEG = 12;

const AXIS: Record<WalkSpec['forward'], THREE.Vector3> = {
  '+z': new THREE.Vector3(0, 0, 1), '-z': new THREE.Vector3(0, 0, -1), '+x': new THREE.Vector3(1, 0, 0), '-x': new THREE.Vector3(-1, 0, 0),
};
interface Driven { bone: THREE.Object3D; chain: THREE.Object3D[]; saved: THREE.Quaternion; applied: boolean }
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), parent = new THREE.Quaternion(), wq = new THREE.Quaternion();
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), f = new THREE.Vector3(), l = new THREE.Vector3(), u = new THREE.Vector3();

class GazeBones {
  /** The joints (neck chain, head), then the eyes (left, right); null where the model lacks the bone. */
  private readonly joints: Array<Driven | null>;
  private readonly eyes: Array<Driven | null>;
  readonly missing: string[] = [];
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly forward: THREE.Vector3;
  private readonly left: THREE.Vector3;

  constructor(private readonly object: THREE.Object3D, rig: GazeRig, forward: WalkSpec['forward']) {
    this.forward = AXIS[forward].clone();
    this.left = new THREE.Vector3().crossVectors(this.up, this.forward);
    const drive = (name: string): Driven | null => {
      const bone = object.getObjectByName(name);
      const chain = bone ? ancestors(bone, object) : null;
      if (!bone || !chain) { this.missing.push(name); return null; }
      return { bone, chain, saved: new THREE.Quaternion(), applied: false };
    };
    this.joints = rig.joints.map((j) => drive(j.bone));
    this.eyes = rig.eyes ? [drive(rig.eyes.left), drive(rig.eyes.right)] : [];
  }

  /** The wanted gaze at a world point, relative to the body: yaw toward the model's left (+X facing the viewer), pitch down. */
  aim(target: THREE.Vector3, roll: number): GazeAim | null {
    const head = this.joints[this.joints.length - 1];
    if (!head) return null;
    head.bone.getWorldPosition(v1);
    const d = v2.subVectors(target, v1);
    this.object.getWorldQuaternion(wq);
    f.copy(this.forward).applyQuaternion(wq); l.copy(this.left).applyQuaternion(wq); u.copy(this.up).applyQuaternion(wq);
    const df = d.dot(f), dl = d.dot(l), du = d.dot(u);
    return { yaw: Math.atan2(dl, df), pitch: Math.atan2(-du, Math.hypot(dl, df)), roll };
  }

  /** Where the head is in the world now (null without the bone). */
  headAt(out: THREE.Vector3): THREE.Vector3 | null {
    const head = this.joints[this.joints.length - 1];
    return head ? head.bone.getWorldPosition(out) : null;
  }

  /** Take the layer off (the clip's pose and the turn layer's lead come back). */
  restore(): void {
    for (const d of [...this.eyes, ...this.joints].reverse()) if (d?.applied) { d.bone.quaternion.copy(d.saved); d.applied = false; }
  }

  /** Put the offsets on, parents first (the neck chain, the head, then the eyes). */
  apply(o: GazeOut): void {
    this.joints.forEach((d, i) => { const j = o.joints[i]; if (d && j) this.turn(d, j.yaw, j.pitch, j.roll); });
    if (o.eyes) for (const d of this.eyes) if (d) this.turn(d, o.eyes.yaw, o.eyes.pitch, 0);
  }

  private turn(d: Driven, yaw: number, pitch: number, roll: number): void {
    if (yaw === 0 && pitch === 0 && roll === 0) return;
    // Yaw about up (toward +X facing the viewer), roll about forward (the top toward its right), pitch about left (down).
    q1.setFromAxisAngle(this.up, yaw).multiply(q2.setFromAxisAngle(this.forward, roll)).multiply(q3.setFromAxisAngle(this.left, pitch));
    parent.identity();
    for (let i = d.chain.length - 1; i >= 0; i--) parent.multiply(d.chain[i]!.quaternion);
    d.saved.copy(d.bone.quaternion);
    d.applied = true;
    d.bone.quaternion.premultiply(parent).premultiply(q1).premultiply(parent.invert());
  }
}

/** The look-at layer of one companion: its solver, its bones and its target. */
export class CompanionGaze {
  private target: { point: THREE.Vector3; roll: boolean } | null = null;
  private last: GazeOut | null = null;

  constructor(readonly rig: GazeRig, private readonly bones: GazeBones, private readonly solver = new GazeSolver(rig)) {}

  /** The look-at layer for a placed body, or null without `behaviour.lookAt` (or without its head bone). */
  static for(data: CompanionData, object: THREE.Object3D, forward: WalkSpec['forward'], log: (level: 'info' | 'warn', msg: string) => void = () => undefined): CompanionGaze | null {
    const spec = data.behaviour.lookAt;
    if (!spec) return null;
    const rig = resolveGazeRig(spec), bones = new GazeBones(object, rig, forward);
    if (bones.missing.includes(spec.head.bone)) { log('warn', `companion '${data.id}': look-at off: the model has no head bone '${spec.head.bone}'`); return null; }
    if (bones.missing.length) log('warn', `companion '${data.id}': the look-at skips bones the model lacks: ${bones.missing.join(', ')}`);
    log('info', `companion '${data.id}': look-at on (${rig.joints.length} joints${rig.eyes ? ', eyes' : ''})`);
    return new CompanionGaze(rig, bones);
  }

  /** Look at a world point (null: no target, back to rest); `roll`: tilt the head (spoken to). */
  setTarget(point: THREE.Vector3 | null, roll = false): void {
    if (!point) { this.target = null; return; }
    if (this.target) { this.target.point.copy(point); this.target.roll = roll; } else this.target = { point: point.clone(), roll };
  }

  /** The offsets the last frame put on (for the stage's tests). */
  get offsets(): GazeOut | null { return this.last; }

  restore(): void { this.bones.restore(); }
  /** Where the head is in the world now (the cursor's plane is at its depth). */
  headAt(out: THREE.Vector3): THREE.Vector3 | null { return this.bones.headAt(out); }

  /** One drawn frame: aim, solve (yielding to `owns`, sharing limits with the turn layer's yaw per bone), apply. */
  update(dt: number, owns: readonly string[], turnYaw: (bone: string) => number): void {
    const t = this.target;
    const aim = t ? this.bones.aim(t.point, t.roll ? (SPOKEN_TILT_DEG * Math.PI) / 180 : 0) : null;
    this.last = this.solver.update(dt, aim, owns, this.rig.joints.map((j) => turnYaw(j.bone)));
    this.bones.apply(this.last);
  }
}

function ancestors(bone: THREE.Object3D, root: THREE.Object3D): THREE.Object3D[] | null {
  const chain: THREE.Object3D[] = [];
  for (let o = bone.parent; o; o = o.parent) {
    if (o === root) return chain;
    chain.push(o);
  }
  return null;
}
