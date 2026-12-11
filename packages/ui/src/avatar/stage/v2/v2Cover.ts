/**
 * A v2 companion on the stage, as pixels (the idle canvas, C8): the box it covers and how fast anything on it moves.
 * The v1 stage reads both from its actor's swept body and motion probes (stageView.ts `measure`); a v2 body has neither,
 * so this reads its own skeleton: every joint, projected through the stage frame, once per update.
 *
 * - The box is the joints' box with room for the flesh round them (ears, a snout and a tail end past their last joint):
 *   that room is measured once, on the model as it is placed, as a share of its height, and scales with the height it is
 *   drawn at. The region canvas (region.ts), the click-through hit test and the cursor's "near" all read this one box.
 * - The motion is the fastest joint on screen, pixels per second, and how far the fastest one has gone since the last
 *   drawn frame: what the governor (governor/frameGovernor.ts) and the pace (v2Still.ts) decide the frame rate from.
 *
 * - The body's own outline (v2Silhouette.ts) is the desktop's hit test: the box takes clicks well beside the body, the
 *   outline only on it. The box stays the outline's first, cheap check.
 *
 * It never draws and never moves the body. A stand-in with no joints is read as its origin and its bounding box.
 */
import * as THREE from 'three';
import { project, type StageFrame } from '../space/frame.ts';
import type { Rect } from '../space/region.ts';
import { V2Silhouette } from './v2Silhouette.ts';

/** The flesh round the joints as a share of the body's height, when the placed model has no skin to measure (a bare skeleton). */
const FLESH_UNMEASURED = 0.18;
/** The measured share is kept inside these (a degenerate skin never makes the box useless or stage-sized). */
const FLESH_RANGE = [0.05, 0.5] as const;

const finite = (b: THREE.Box3) => !b.isEmpty() && [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].every(Number.isFinite);

export class V2Cover {
  private readonly joints: THREE.Object3D[] = [];
  /** The flesh round the joints, as a share of the body's height. */
  readonly flesh: number;
  private box: Rect | null = null;
  /** Pre-allocated ping-pong buffers for joint screen coords (zero per-frame heap allocations). */
  private bufA: Float64Array;
  private bufB: Float64Array;
  private drawnBuf: Float64Array;
  private hasLast = false;
  private hasDraw = false;
  private useA = true;
  private motion = 0;
  private displaced = Infinity;
  private readonly tmp = new THREE.Box3();
  /** The body's outline (null: no mesh to measure; the box answers instead). */
  private readonly outline: V2Silhouette | null;
  /** The frame the last pose was measured through, and how many poses have been measured. */
  private frame: StageFrame | null = null;
  private pose = 0;

  /** `object`: the body as placed, still in its rest pose (the flesh is measured here, once). */
  constructor(private readonly object: THREE.Object3D) {
    object.updateWorldMatrix(true, true);
    object.traverse((o) => { if ((o as THREE.Bone).isBone) this.joints.push(o); });
    const n = Math.max(1, this.joints.length) * 2;
    this.bufA = new Float64Array(n);
    this.bufB = new Float64Array(n);
    this.drawnBuf = new Float64Array(n);
    this.flesh = this.measureFlesh();
    this.outline = V2Silhouette.of(object);
  }

  /** How far the skin reaches past the joints' box, as a share of the skin's height (rest pose). */
  private measureFlesh(): number {
    if (!this.joints.length) return FLESH_UNMEASURED;
    const bones = new THREE.Box3(), skin = new THREE.Box3(), v = new THREE.Vector3();
    for (const j of this.joints) bones.expandByPoint(v.setFromMatrixPosition(j.matrixWorld));
    this.object.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh || !m.geometry) return;
      try {
        if (m.isSkinnedMesh) { m.skeleton.update(); m.computeBoundingBox(); if (m.boundingBox) skin.union(this.tmp.copy(m.boundingBox).applyMatrix4(m.matrixWorld)); return; }
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        if (m.geometry.boundingBox) skin.union(this.tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld));
      } catch { /* a skin that cannot be measured: the unmeasured share below */ }
    });
    const height = skin.max.y - skin.min.y;
    if (!finite(skin) || !finite(bones) || !(height > 0)) return FLESH_UNMEASURED;
    const past = Math.max(0, bones.min.x - skin.min.x, skin.max.x - bones.max.x, bones.min.y - skin.min.y, skin.max.y - bones.max.y, bones.min.z - skin.min.z, skin.max.z - bones.max.z);
    return Math.min(FLESH_RANGE[1], Math.max(FLESH_RANGE[0], past / height));
  }

  /**
   * Once per update, after the body stepped: its box on the stage and its joints' motion. `heightPx`: the height it is
   * drawn at (the flesh's room scales with it). `dt` 0 measures the box and leaves the motion as it was.
   */
  measure(f: StageFrame, heightPx: number, dt: number): void {
    this.object.updateWorldMatrix(true, true); // a check that draws nothing still moved the joints
    this.frame = f; this.pose++;
    const now = this.useA ? this.bufA : this.bufB;
    const prev = this.useA ? this.bufB : this.bufA;
    this.useA = !this.useA;
    const { widthPx: W, heightPx: H } = f.sizePx;
    const halfW = W * 0.5, halfH = H * 0.5;
    const t = Math.tan((f.fovDeg * Math.PI) / 360);
    const tx = t * (W / H);
    const dist = f.distance, camY = f.cameraY;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const joints = this.joints;
    const jLen = joints.length;
    if (jLen) {
      for (let i = 0; i < jLen; i++) {
        const e = joints[i]!.matrixWorld.elements;
        const depth = dist - e[14]!;
        const px = halfW + (e[12]! / (depth * tx)) * halfW;
        const py = halfH - ((e[13]! - camY) / (depth * t)) * halfH;
        now[i * 2] = px; now[i * 2 + 1] = py;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    } else {
      const e = this.object.matrixWorld.elements;
      const depth0 = dist - e[14]!;
      const px0 = halfW + (e[12]! / (depth0 * tx)) * halfW;
      const py0 = halfH - ((e[13]! - camY) / (depth0 * t)) * halfH;
      now[0] = px0; now[1] = py0;
      minX = maxX = px0; minY = maxY = py0;
      const b = this.tmp.setFromObject(this.object);
      if (finite(b)) for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const p = project(f, { x, y, z });
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    const room = jLen ? this.flesh * Math.max(0, heightPx) : 0;
    this.box = Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minY) && Number.isFinite(maxY)
      ? { minX: minX - room, maxX: maxX + room, minY: minY - room, maxY: maxY + room }
      : null;
    const len = now.length;
    if (dt > 0 && this.hasLast) {
      let maxSq = 0;
      for (let i = 0; i < len; i += 2) {
        const dx = now[i]! - prev[i]!, dy = now[i + 1]! - prev[i + 1]!;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxSq) maxSq = d2;
      }
      this.motion = Math.sqrt(maxSq) / dt;
    }
    this.hasLast = true;
    if (this.hasDraw) {
      let maxSq = 0;
      const drawn = this.drawnBuf;
      for (let i = 0; i < len; i += 2) {
        const dx = now[i]! - drawn[i]!, dy = now[i + 1]! - drawn[i + 1]!;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxSq) maxSq = d2;
      }
      this.displaced = Math.sqrt(maxSq);
    } else {
      this.displaced = Infinity;
    }
  }

  /** The box it covers on the stage, stage pixels (null before the first measure). */
  get rect(): Rect | null { return this.box; }
  /** The fastest joint on screen at the last update, stage pixels per second. */
  get motionPxPerSecond(): number { return this.motion; }
  /** How far the fastest joint has gone on screen since the last drawn frame, stage pixels (Infinity: never drawn). */
  get displacedPx(): number { return this.displaced; }
  /** The frame was drawn: displacement counts from here. */
  markDrawn(): void {
    if (this.hasLast) {
      const latest = this.useA ? this.bufB : this.bufA;
      this.drawnBuf.set(latest);
      this.hasDraw = true;
    }
    this.displaced = 0;
  }
  /** Is this stage pixel inside the box it covers? A box test: constant time. */
  hit(x: number, y: number): boolean {
    const r = this.box;
    return !!r && x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY;
  }
  /** Is this stage pixel on the body itself: inside the box, then on its drawn outline (the box alone when it has none)? */
  hitBody(x: number, y: number): boolean {
    if (!this.hit(x, y)) return false;
    return this.outline && this.frame ? this.outline.hit(x, y, this.frame, this.pose) : true;
  }
}
