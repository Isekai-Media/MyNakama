/**
 * Look-at (the authoring pipeline's kit.js 426–439, ported): the manifest's `lookAt` joints turn toward a world point within their
 * limits, each taking its share of the turn, easing at `speed` a second. A clip in `off`, or one with its eyes closed
 * (a sleeper), leaves the head alone; a target too far behind is given up and the head faces forward again.
 */
import * as THREE from 'three';
import type { ManifestLookAt } from '@nakama/contracts/companion';
import { D2R, type Pose } from './pose.ts';

/** A target further round than this many times the yaw limit is behind it: it gives up and faces forward. */
const LOOK_GIVE_UP = 2.1;
/** A look smaller than this, degrees in yaw and in pitch, is not applied (the clip's head stays exactly as it is). */
const LOOK_MIN_DEG = 0.05;
/** The joint whose position the look is measured from. */
const LOOK_FROM = 'Head';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const hp = new THREE.Vector3(), ld = new THREE.Vector3();

export class LookLayer {
  on = true;
  target: THREE.Vector3 | null = null;
  /** The look now and its aim, degrees (yaw left positive, pitch up positive). */
  yaw = 0;
  pitch = 0;
  wantYaw = 0;
  wantPitch = 0;

  constructor(readonly spec: ManifestLookAt, private readonly pose: Pose) {}

  /** One frame, after the clip and the sway: `clip` is the clip playing, `clipEyes` its `eyes`. */
  step(dt: number, clip: string, clipEyes?: string): void {
    const L = this.spec, head = this.pose.bones[LOOK_FROM];
    let wy = 0, wp = 0;
    if (this.on && this.target && head && !L.off.includes(clip) && clipEyes !== 'closed') { // a sleeper does not look
      const body = this.pose.object;
      body.updateMatrixWorld(true);
      head.getWorldPosition(hp);
      body.worldToLocal(ld.copy(this.target)).sub(body.worldToLocal(hp)); // the target from the head, in body axes
      const yaw = Math.atan2(ld.x, ld.z) / D2R, pitch = Math.atan2(ld.y, Math.hypot(ld.x, ld.z)) / D2R;
      if (Math.abs(yaw) < L.limits.yaw * LOOK_GIVE_UP) { wy = clamp(yaw, -L.limits.yaw, L.limits.yaw); wp = clamp(pitch, -L.limits.down, L.limits.up); }
    }
    this.wantYaw = wy; this.wantPitch = wp;
    const k = dt ? 1 - Math.exp(-dt * L.speed) : 1;
    this.yaw += (wy - this.yaw) * k; this.pitch += (wp - this.pitch) * k;
    if (Math.abs(this.yaw) < LOOK_MIN_DEG && Math.abs(this.pitch) < LOOK_MIN_DEG) return;
    for (const [j, share] of L.joints) { this.pose.addTurn(j, 'y', this.yaw * share); this.pose.addTurn(j, 'x', -this.pitch * share); }
  }
}
