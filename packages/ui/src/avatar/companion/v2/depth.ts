/**
 * Depth through scale (finding 5): the companion comes nearer by growing and goes further by shrinking, against its
 * default size, about its feet. The contract is frozen on the card (`## Depth contract (frozen)`): the brain's
 * `closer` / `further` rows call `CompanionEngine.setDepth` and build no scaling of their own.
 *
 * Each frame, after the body has moved (engine.ts): the drawn scale eases to the target, the model's scale is its base
 * times that, its lift off the ground stays what it was (only the body grows), its ground speed grows with it (the
 * body's `stride`), and the roam region's sides come in by the extra body radius, the body pushed in with them.
 */
import * as THREE from 'three';
import type { ManifestScale } from '@nakama/contracts/companion';
import { inRoam, roamX, type RoamBounds } from '../behaviour.ts';

/** The depth range, as data: the far and near ends (scales against the default size), the steps each side, the ease. */
export const DEPTH = {
  /** The smallest it is drawn, far away. */
  far: 0.4,
  /** The biggest it is drawn, nearest the lens (lower when the walls cannot hold a bigger body). */
  near: 2.5,
  /** Steps from the default to each end, geometric (`near^(n/steps)`, `far^(n/steps)`). */
  steps: 4,
  /** The ease's time constant, seconds: the drawn scale covers 63% of the way to its target in this. */
  easeS: 0.45,
} as const;

/** Under this the drawn scale counts as arrived (it snaps to the target). */
const ARRIVED = 1e-4;
/** Comparing scales on the ladder. */
const EPS = 1e-9;

export type DepthTarget = number | 'closer' | 'further' | 'default';
export type EngineDepth =
  | { ok: true; target: number; step: number; now: number; limit: 'near' | 'far' | null; held: boolean; by: 'range' | 'walls' | null }
  | { ok: false; reason: 'not-a-depth'; target: number; step: number; now: number };

/** What the depth layer moves, the body's side of it (body.ts). */
interface DepthBody {
  actor: { x: number; y: number; z: number; speed: number };
  roam: RoamBounds | null;
  /** The ground speed's factor (the drawn scale: a bigger body strides further). */
  stride: number;
  /** The root's rise above its rest, in its parent's units. */
  liftNow(): number;
}

/** The body's ground radius from its measurements (stage/v2Frame.ts's `v2Metrics`, the same circle the walls are laid by). */
export function depthRadius(s: ManifestScale): number { return Math.max(s.length, s.width, Math.hypot(s.length, s.width) / 2); }

/** The step a scale stands on: 0 the default, +n nearer, -n further (fractional between two steps). */
export function depthStep(scale: number): number {
  if (Math.abs(scale - 1) < EPS) return 0;
  return scale > 1 ? (DEPTH.steps * Math.log(scale)) / Math.log(DEPTH.near) : (-DEPTH.steps * Math.log(scale)) / Math.log(DEPTH.far);
}
/** The scale of a step (the inverse of depthStep). */
export function depthOfStep(step: number): number { return step >= 0 ? DEPTH.near ** (step / DEPTH.steps) : DEPTH.far ** (-step / DEPTH.steps); }

/**
 * The walk region for a body drawn `k` times its size, from the region laid for its default size: the sides come in (or
 * go out) by the extra radius along the frustum's slope (frame.ts lays them by `r sqrt(1 + taper^2)`), the near edge by
 * the extra radius, never past the far edge.
 */
export function roamAtDepth(base: RoamBounds, k: number, radius: number): RoamBounds {
  const slope = Math.sqrt(1 + (base.taper ?? 0) ** 2), dx = (k - 1) * radius * slope;
  const z: [number, number] = [base.z[0], Math.max(base.z[0], base.z[1] - (k - 1) * radius)];
  return { x: [base.x[0] + dx, base.x[1] - dx], z, ...(base.taper !== undefined ? { taper: base.taper } : {}) };
}

/** The biggest scale whose walk region still holds the body at its far edge (null: no region, the walls set no end). */
export function wallsNear(base: RoamBounds | null, radius: number): number | null {
  if (!base || radius <= 0) return null;
  const slope = Math.sqrt(1 + (base.taper ?? 0) ** 2), half = (base.x[1] - base.x[0]) / 2 - (base.taper ?? 0) * Math.max(0, base.z[0]);
  return Math.max(1, 1 + half / (radius * slope));
}

export class DepthLayer {
  /** The scale it eases to, and the scale drawn now. */
  target = 1;
  now = 1;
  private readonly radius: number;
  private readonly base: THREE.Vector3;
  /** Root-parent units to the model's own, times its base scale: the root's lift in the model's parent's units. */
  private readonly liftUnit: number;
  /** The region as the stage laid it (default size), and the one this layer last wrote into the body. */
  private baseRoam: RoamBounds | null = null;
  private written: RoamBounds | null = null;
  private writtenAt = NaN;

  /** `air`: the lift (root-parent units) under which the body is on the ground; only the rise above it is held. */
  constructor(scale: ManifestScale, private readonly node: THREE.Object3D, root: THREE.Object3D | null, private readonly air: number) {
    this.radius = depthRadius(scale);
    this.base = node.scale.clone();
    let unit = node.scale.y;
    for (let o = root?.parent ?? null; o && o !== node; o = o.parent) unit *= o.scale.y;
    this.liftUnit = root ? unit : 0;
  }

  /** The near end now, and what set it. */
  nearEnd(): { k: number; by: 'range' | 'walls' } {
    const w = wallsNear(this.baseRoam, this.radius);
    return w !== null && w < DEPTH.near ? { k: w, by: 'walls' } : { k: DEPTH.near, by: 'range' };
  }

  set(to: DepthTarget): EngineDepth {
    const end = this.nearEnd();
    let want: number;
    if (to === 'default') want = 1;
    else if (to === 'closer' || to === 'further') want = depthOfStep(Math.round(depthStep(this.target)) + (to === 'closer' ? 1 : -1));
    else if (typeof to === 'number' && Number.isFinite(to)) want = to;
    else return { ok: false, reason: 'not-a-depth', target: this.target, step: depthStep(this.target), now: this.now };
    if (to === 'closer' && this.target < end.k - EPS) want = Math.min(want, end.k); // the last step stops at the end
    const k = Math.min(end.k, Math.max(DEPTH.far, want));
    this.target = k;
    return this.answer(want, end);
  }

  private answer(want: number, end = this.nearEnd()): EngineDepth & { ok: true } {
    const k = this.target, atNear = k >= end.k - EPS, atFar = k <= DEPTH.far + EPS;
    const limit = atNear ? 'near' : atFar ? 'far' : null;
    const held = (atNear && want > end.k + EPS) || (atFar && want < DEPTH.far - EPS);
    return { ok: true, target: k, step: depthStep(k), now: this.now, limit, held, by: limit === 'near' ? end.by : limit === 'far' ? 'range' : null };
  }

  /** The answer as it stands (asking nothing). */
  get state(): EngineDepth { return this.answer(this.target); }

  /**
   * One frame, after the body moved its node: ease, scale the model about its feet, hold its lift, narrow its region and
   * keep it inside. A region the stage gave since the last frame (the body's `roam` is not the one written here) is the
   * new default-size region.
   */
  step(dt: number, body: DepthBody): void {
    if (body.roam !== this.written) { this.baseRoam = body.roam; this.writtenAt = NaN; const end = this.nearEnd().k; if (this.target > end) this.target = end; }
    const gap = this.target - this.now;
    this.now = Math.abs(gap) < ARRIVED ? this.target : this.now + gap * (1 - Math.exp(-Math.max(0, dt) / DEPTH.easeS));
    const k = this.now;
    this.node.scale.copy(this.base).multiplyScalar(k);
    body.stride = k;
    const rise = Math.max(0, body.liftNow() - this.air);
    this.node.position.y = body.actor.y - (k - 1) * rise * this.liftUnit; // off the ground, the lift it had
    if (!this.baseRoam) { this.written = null; return; }
    if (this.writtenAt === k) { body.roam = this.written; return; }
    const was = this.written ?? this.baseRoam;
    const kr = Math.min(k, this.nearEnd().k); // mid-ease past a new near end (a resize): never an inverted region
    this.written = kr === 1 ? this.baseRoam : roamAtDepth(this.baseRoam, kr, this.radius); this.writtenAt = k;
    body.roam = this.written;
    if (inRoam(was, body.actor.x, body.actor.z)) this.keepInside(body);
  }

  /**
   * The walls came in: a body that was inside them is moved in with them. One already outside (leaving the frame on
   * purpose, its walk home under way) is left to its own road.
   */
  private keepInside(body: DepthBody): void {
    const b = this.written!, a = body.actor;
    const z = Math.min(b.z[1], Math.max(b.z[0], a.z)), [lo, hi] = roamX(b, z);
    const x = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, a.x));
    if (x === a.x && z === a.z) return;
    a.x = x; a.z = z;
    this.node.position.x = x; this.node.position.z = z;
  }
}
