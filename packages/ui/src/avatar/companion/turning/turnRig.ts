/**
 * The turn layer on the skeleton: puts turnLayer.ts's angles on the bones `behaviour.turning` names, ADDITIVELY on top
 * of the pose the mixer just wrote, and takes them off again before the next mixer update (so a bone no clip animates
 * never accumulates). Each angle turns its bone about a MODEL axis (up, forward, the creature's left) through the bone's
 * pivot, whatever the bone's own axes are, so no rig convention is assumed and no bone name is code.
 * The follow-through (followThrough.ts, ruling R-D) rides the same bones: its yaw adds to the head, tail and wing-tip yaw,
 * its pitch turns those bones by the same shares about the model's left axis. It has no other bone.
 */
import * as THREE from 'three';
import type { BoneShares, TurningSpec, WalkSpec } from '../behaviour.ts';
import type { TurnPose } from './turnLayer.ts';
import type { FollowThroughPose } from './followThrough.ts';

const AXIS: Record<WalkSpec['forward'], THREE.Vector3> = {
  '+z': new THREE.Vector3(0, 0, 1), '-z': new THREE.Vector3(0, 0, -1), '+x': new THREE.Vector3(1, 0, 0), '-x': new THREE.Vector3(-1, 0, 0),
};

type Channel = 'spine' | 'head' | 'tail' | 'wingTip' | 'rollGround' | 'rollAir' | 'pitch';
interface Driven { bone: THREE.Object3D; chain: THREE.Object3D[]; share: Record<Channel, number>; saved: THREE.Quaternion; applied: boolean }

const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), parent = new THREE.Quaternion();

export class TurnRig {
  private readonly driven: Driven[] = [];
  private readonly byName: Map<string, Driven>;
  /** Bones the data names that the model does not have (skipped). */
  readonly missing: string[] = [];
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly forward: THREE.Vector3;
  private readonly left: THREE.Vector3;

  constructor(object: THREE.Object3D, spec: TurningSpec, forward: WalkSpec['forward']) {
    this.forward = AXIS[forward].clone();
    this.left = new THREE.Vector3().crossVectors(this.up, this.forward); // the side a growing heading turns toward
    const maps: Record<Channel, BoneShares> = {
      spine: spec.spine.bones, head: spec.head.bones, tail: spec.tail.bones, wingTip: spec.wingTips?.bones ?? {}, rollGround: spec.lean.groundBones, rollAir: spec.lean.airBones, pitch: spec.pitch.bones,
    };
    const byName = new Map<string, Driven>();
    for (const [channel, map] of Object.entries(maps) as Array<[Channel, BoneShares]>) {
      for (const [name, share] of Object.entries(map)) {
        let d = byName.get(name);
        if (!d) {
          const bone = object.getObjectByName(name);
          const chain = bone ? ancestors(bone, object) : null;
          if (!bone || !chain) { if (!this.missing.includes(name)) this.missing.push(name); continue; }
          d = { bone, chain, share: { spine: 0, head: 0, tail: 0, wingTip: 0, rollGround: 0, rollAir: 0, pitch: 0 }, saved: new THREE.Quaternion(), applied: false };
          byName.set(name, d);
        }
        d.share[channel] = share;
      }
    }
    // Parents first: a child's model axes are taken after its parent's turn, so down a chain the shares add up.
    this.driven = [...byName.values()].sort((a, b) => a.chain.length - b.chain.length);
    this.byName = byName;
  }

  /** The yaw this layer (and the follow-through, when given) puts on a bone now (radians; 0 for a bone it does not drive): the look-at shares its limits. */
  yawOn(name: string, p: TurnPose, ft?: FollowThroughPose): number {
    const d = this.byName.get(name);
    return d ? yawOf(d.share, p, ft) : 0;
  }

  /** Take the layer off (the clip's own pose comes back): call before the mixer writes the next frame. */
  restore(): void {
    for (const d of this.driven) if (d.applied) { d.bone.quaternion.copy(d.saved); d.applied = false; }
  }

  /** Put the layer on top of the pose the mixer wrote this frame. */
  apply(p: TurnPose, ft?: FollowThroughPose): void {
    for (const d of this.driven) {
      const s = d.share;
      const yaw = yawOf(s, p, ft);
      const roll = (s.rollGround * (1 - p.air) + s.rollAir * p.air) * p.roll;
      const pitch = s.pitch * p.pitch + (ft ? s.head * ft.headPitch + s.tail * ft.tailPitch + s.wingTip * ft.wingTipPitch : 0);
      if (yaw === 0 && roll === 0 && pitch === 0) continue;
      // The turn about model axes: yaw about up, roll toward the turn's centre (about forward), nose up (about left).
      q1.setFromAxisAngle(this.up, yaw).multiply(q2.setFromAxisAngle(this.forward, -roll)).multiply(q3.setFromAxisAngle(this.left, -pitch));
      parent.identity();
      for (let i = d.chain.length - 1; i >= 0; i--) parent.multiply(d.chain[i]!.quaternion);
      // local' = P^-1 · R · P · local: R about model axes, through the bone's own pivot.
      d.saved.copy(d.bone.quaternion);
      d.applied = true;
      d.bone.quaternion.premultiply(parent).premultiply(q1).premultiply(parent.invert());
    }
  }
}

/** A bone's yaw: the turn layer's channels by their shares, plus the follow-through's on the head, tail and wing tips. */
function yawOf(s: Record<Channel, number>, p: TurnPose, ft?: FollowThroughPose): number {
  const own = s.spine * p.spineYaw + s.head * p.headYaw + s.tail * p.tailYaw + s.wingTip * p.wingTipYaw;
  return ft ? own + s.head * ft.headYaw + s.tail * ft.tailYaw + s.wingTip * ft.wingTipYaw : own;
}

/** The bone's ancestors up to (not including) `root`, nearest first; null when the bone is not under it. */
function ancestors(bone: THREE.Object3D, root: THREE.Object3D): THREE.Object3D[] | null {
  const chain: THREE.Object3D[] = [];
  for (let o = bone.parent; o; o = o.parent) {
    if (o === root) return chain;
    chain.push(o);
  }
  return null;
}
