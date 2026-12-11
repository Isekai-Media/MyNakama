/**
 * Springs (the authoring pipeline's springs.js, ported): secondary motion (tail, ears, hair, anything that hangs or trails) on top of
 * ANY clip; no clip is re-authored. It runs every frame AFTER the clip, the look-at and the face have posed the body, so
 * whatever the clip says a joint's pose is becomes that joint's REST pose for this frame, and the spring lags, overshoots
 * and settles round it. Off (`on = false`), the clip pose is left exactly as it was (the S9 A/B, the authoring pipeline's Physics button).
 *
 * The method is the spring bone, so the numbers mean what they mean in any spring-bone viewer: each joint keeps the world position of its
 * tail end. Every fixed step: next = tail + (tail − prev)·(1 − drag) + restDir·stiffness·h + gravityDir·gravity·h + wind·h;
 * then next is put back at the bone's length, pushed out of every collider (its own hit radius added), put back at length
 * again, and the joint is turned so the bone points at it. Steps are fixed (1/60 s): the same at any frame rate.
 */
import * as THREE from 'three';
import type { ManifestSprings, PerJoint, SpringChain } from '@nakama/contracts/companion';

/** One fixed step, seconds (spring-bone viewers step at 60 a second). */
const SPRING_STEP_S = 1 / 60;
/** The most fixed steps one frame runs, unless the manifest says (a long frame does not run away). */
export const SPRING_MAX_STEPS = 3;
/** The share of the body's travel a chain is carried along with, unless the manifest says (a run does not pin it back like a gale). */
export const SPRING_FOLLOW = 0.8;
/** The defaults per joint: stiffness, drag, gravity, hit radius (metres). */
export const SPRING_STIFFNESS = 1;
export const SPRING_DRAG = 0.4;
export const SPRING_GRAVITY = 0;
export const SPRING_RADIUS = 0.02;
/**
 * The safe bounds of a companion's spring profile, [low, high] (swap part 1; Addendum 4 on the base set: "exaggerated
 * … as a standard"). Exaggerated is allowed: an authored value past a bound is clamped to it, never refused. Each bound keeps
 * the step stable: drag above 0 so a swing dies, at most 1 so it never reverses; stiffness and gravity at most 10 (the
 * pull a 1/60 s step can take without the tail snapping past its rest); a hit radius at most 25 cm; a limit at most a
 * half turn; follow a share; at most 6 fixed steps a frame. Today's defaults sit inside every one.
 */
export const SPRING_BOUNDS = {
  stiffness: [0, 10],
  drag: [0.05, 1],
  gravity: [0, 10],
  radius: [0, 0.25],
  limit: [0, 180],
  follow: [0, 1],
  wind: [0, 1],
  maxSteps: [1, 6],
} as const satisfies Record<string, readonly [number, number]>;
const clampTo = (k: keyof typeof SPRING_BOUNDS, v: number): number => Math.min(SPRING_BOUNDS[k][1], Math.max(SPRING_BOUNDS[k][0], v));
/** The wind's defaults: from +x, a gust of 0.6 of its strength, a 3.1 s period; and its two waves' mix. */
const WIND_GUST = 0.6;
const WIND_PERIOD_S = 3.1;
const WIND_SLOW_SHARE = 0.6;
const WIND_FAST_SHARE = 0.4;
const WIND_FAST_PERIOD = 0.37;
const WIND_FAST_PHASE = 1.3;
/** A last bone with no end named carries on along its parent's direction, this share of its own offset (never under 2 cm). */
const TAIL_CARRY = 0.7;
const TAIL_MIN_M = 0.02;
/** A tail further than this many bone lengths from its joint was moved from under it (a teleport): it is put back at rest. */
const SNAP_LENGTHS = 3;
/** A body move larger than this (metres, per frame) is a teleport, not travel: the chains do not follow it. */
const TRAVEL_MAX_M = 1;

const TAU = Math.PI * 2;
const per = (v: PerJoint | undefined, i: number, d: number): number => (Array.isArray(v) ? (v[Math.min(i, v.length - 1)] ?? d) : (v ?? d));
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3();

interface Collider { name: string; o: THREE.Object3D; r: number; a: THREE.Vector3; b: THREE.Vector3 | null; wa: THREE.Vector3; wb: THREE.Vector3 }
interface Joint {
  o: THREE.Object3D; tailL: THREE.Vector3; tail: THREE.Vector3; prev: THREE.Vector3;
  stiffness: number; drag: number; gravity: number; radius: number; limit: number | null;
  wq: THREE.Quaternion; head: THREE.Vector3; lastIn: THREE.Quaternion; lastOut: THREE.Quaternion;
}
interface Chain { name: string; joints: Joint[]; on: boolean; gdir: THREE.Vector3; wind: number; floor: boolean; follow: number; colliders: Collider[]; pq: THREE.Quaternion; fresh: boolean; peak: number }

export class Springs {
  on = true;
  /** With `measure` on, each chain's `peak` keeps the furthest (degrees) any of its joints has swung from the clip pose. */
  measure = false;
  readonly chains: Chain[] = [];
  readonly colliders: Record<string, Collider> = {};
  private acc = 0;
  private t = 0;
  private readonly at = new THREE.Vector3();
  private readonly moved = new THREE.Vector3();
  private readonly follow: number;
  private readonly maxSteps: number;
  private readonly floor: number | null;
  private readonly wind: { dir: THREE.Vector3; strength: number; gust: number; period: number };
  private readonly objects: Record<string, THREE.Object3D>;

  /**
   * Built in the rest pose, before any clip plays. `body` is the placed object: `at`, `to` and `end` are body axes at
   * rest, read through it into each joint's own frame (the authoring pipeline reads them as world points, its body unturned at the origin).
   */
  constructor(spec: ManifestSprings, bones: Record<string, THREE.Object3D>, private readonly body: THREE.Object3D, warn: (msg: string) => void = () => undefined) {
    this.maxSteps = Math.round(clampTo('maxSteps', spec.maxSteps ?? SPRING_MAX_STEPS));
    this.follow = clampTo('follow', spec.follow ?? SPRING_FOLLOW);
    this.floor = spec.floor ?? null;
    this.objects = { ...bones };
    this.wind = { dir: new THREE.Vector3(...(spec.wind?.dir ?? [1, 0, 0])).normalize(), strength: spec.wind?.strength ?? 0, gust: spec.wind?.gust ?? WIND_GUST, period: spec.wind?.period ?? WIND_PERIOD_S };
    body.updateMatrixWorld(true);
    body.getWorldPosition(this.at);
    for (const [name, c] of Object.entries(spec.colliders ?? {})) {
      const o = this.objects[c.joint];
      if (!o) { warn(`springs: collider '${name}' names joint '${c.joint}', which the model lacks`); continue; }
      this.colliders[name] = { name, o, r: c.radius, a: o.worldToLocal(this.world(c.at)), b: c.to ? o.worldToLocal(this.world(c.to)) : null, wa: new THREE.Vector3(), wb: new THREE.Vector3() };
    }
    for (const ch of spec.chains) { const made = this.add(ch); if (!made) warn(`springs: chain '${ch.name}' names a joint the model lacks`); }
  }

  private world(p: [number, number, number]): THREE.Vector3 { return this.body.localToWorld(new THREE.Vector3(...p)); }

  /** The joints the chains move. */
  get count(): number { return this.chains.reduce((n, c) => n + c.joints.length, 0); }

  /** Switched on or off; back on, every chain starts again from the clip pose (no swing stored while it was off). */
  setOn(on: boolean): void { this.on = on; if (on) this.reset(); }
  reset(): void { for (const c of this.chains) c.fresh = true; this.acc = 0; }

  private add(ch: SpringChain): Chain | null {
    const objs = ch.joints.map((n) => this.objects[n]);
    if (objs.some((o) => !o)) return null;
    this.body.updateMatrixWorld(true);
    const joints = (objs as THREE.Object3D[]).map((o, i): Joint => {
      const next = objs[i + 1];
      let tailL: THREE.Vector3;
      if (next) tailL = next.position.clone();
      else if (ch.end) tailL = o.worldToLocal(this.world(ch.end));
      else tailL = o.position.clone().applyQuaternion(o.quaternion.clone().invert()).normalize().multiplyScalar(Math.max(TAIL_MIN_M, o.position.length() * TAIL_CARRY));
      const tail = o.localToWorld(tailL.clone());
      return {
        o, tailL, tail, prev: tail.clone(),
        stiffness: clampTo('stiffness', per(ch.stiffness, i, SPRING_STIFFNESS)), drag: clampTo('drag', per(ch.drag, i, SPRING_DRAG)),
        gravity: clampTo('gravity', per(ch.gravity, i, SPRING_GRAVITY)), radius: clampTo('radius', per(ch.radius, i, SPRING_RADIUS)),
        limit: ch.limit === undefined ? null : clampTo('limit', per(ch.limit, i, 0)), wq: new THREE.Quaternion(), head: new THREE.Vector3(), lastIn: o.quaternion.clone(), lastOut: o.quaternion.clone(),
      };
    });
    const chain: Chain = {
      name: ch.name, joints, on: true, gdir: new THREE.Vector3(...(ch.gravityDir ?? [0, -1, 0])).normalize(), wind: clampTo('wind', ch.wind ?? 1), floor: !!ch.floor, follow: clampTo('follow', ch.follow ?? this.follow),
      colliders: (ch.colliders ?? []).map((n) => this.colliders[n]).filter((c): c is Collider => !!c), pq: new THREE.Quaternion(), fresh: true, peak: 0,
    };
    this.chains.push(chain);
    return chain;
  }

  /** One frame. dt = 0 still turns the joints to where their tails are. */
  step(dt: number): void {
    if (!this.on) return;
    this.acc += dt;
    const n = Math.min(this.maxSteps, Math.floor(this.acc / SPRING_STEP_S));
    this.acc -= n * SPRING_STEP_S;
    if (this.acc > SPRING_STEP_S) this.acc = 0;
    this.t += dt;
    this.body.updateMatrixWorld(true);
    this.body.getWorldPosition(_p).sub(this.at); this.body.getWorldPosition(this.at); // how far the body travelled this frame
    const moved = _p.lengthSq() > 1e-12 && _p.lengthSq() < TRAVEL_MAX_M * TRAVEL_MAX_M ? this.moved.copy(_p) : null;
    for (const k in this.colliders) { const c = this.colliders[k]!; c.wa.copy(c.a).applyMatrix4(c.o.matrixWorld); if (c.b) c.wb.copy(c.b).applyMatrix4(c.o.matrixWorld); }
    const w = this.wind, wk = w.strength ? w.strength * (1 + w.gust * (Math.sin((this.t * TAU) / w.period) * WIND_SLOW_SHARE + Math.sin((this.t * TAU) / (w.period * WIND_FAST_PERIOD) + WIND_FAST_PHASE) * WIND_FAST_SHARE)) : 0;
    for (const ch of this.chains) {
      if (!ch.on) continue;
      const root = ch.joints[0]!.o;
      root.parent!.matrixWorld.decompose(_p, ch.pq, _s);
      const scale = _s.x;
      _m.copy(root.parent!.matrixWorld);
      let pq = ch.pq;
      for (const j of ch.joints) {
        const o = j.o;
        if (moved && ch.follow) { j.tail.addScaledVector(moved, ch.follow); j.prev.addScaledVector(moved, ch.follow); }
        // the clip's pose for this joint this frame: what the mixer just wrote, or (if nothing rewrote it) what it was before the spring turned it
        if (o.quaternion.equals(j.lastOut)) o.quaternion.copy(j.lastIn); else j.lastIn.copy(o.quaternion);
        _m2.compose(o.position, o.quaternion, o.scale).premultiply(_m); // the joint's world matrix in its clip pose
        j.head.setFromMatrixPosition(_m2); _a.copy(j.tailL).applyMatrix4(_m2); // _a: where the tail end rests
        const L = _a.distanceTo(j.head);
        _b.subVectors(_a, j.head).divideScalar(L || 1); // _b: the rest direction
        if (ch.fresh || j.tail.distanceToSquared(j.head) > SNAP_LENGTHS * SNAP_LENGTHS * L * L + 1) { j.tail.copy(_a); j.prev.copy(_a); }
        for (let i = 0; i < n; i++) {
          _c.subVectors(j.tail, j.prev).multiplyScalar(1 - j.drag).add(j.tail); // inertia
          _c.addScaledVector(_b, j.stiffness * SPRING_STEP_S * scale).addScaledVector(ch.gdir, j.gravity * SPRING_STEP_S * scale);
          if (wk && ch.wind) _c.addScaledVector(w.dir, wk * ch.wind * SPRING_STEP_S * scale);
          _c.sub(j.head).setLength(L).add(j.head);
          const r = j.radius * scale;
          let hit = false;
          for (const c of ch.colliders) {
            let cp = c.wa;
            if (c.b) { _d.subVectors(c.wb, c.wa); const k = THREE.MathUtils.clamp(_n.subVectors(_c, c.wa).dot(_d) / (_d.lengthSq() || 1), 0, 1); cp = _n.copy(c.wa).addScaledVector(_d, k); }
            const min = c.r * scale + r, d2 = _c.distanceToSquared(cp);
            if (d2 < min * min) { _d.subVectors(_c, cp); if (d2 < 1e-12) _d.copy(_b); _c.copy(cp).addScaledVector(_d.normalize(), min); hit = true; }
          }
          if (ch.floor && this.floor !== null && _c.y < this.floor + r) { _c.y = this.floor + r; hit = true; }
          if (hit) _c.sub(j.head).setLength(L).add(j.head);
          j.prev.copy(j.tail); j.tail.copy(_c);
        }
        _c.subVectors(j.tail, j.head).normalize();
        if (j.limit !== null) {
          const max = (j.limit * Math.PI) / 180, ang = _b.angleTo(_c);
          if (ang > max) { _d.crossVectors(_b, _c).normalize(); _c.copy(_b).applyAxisAngle(_d, max); j.tail.copy(j.head).addScaledVector(_c, L); }
        }
        if (this.measure) { const a = (_b.angleTo(_c) * 180) / Math.PI; if (a > ch.peak) ch.peak = a; }
        _q.setFromUnitVectors(_b, _c); // the turn from the rest direction to where the tail is
        j.wq.multiplyQuaternions(pq, o.quaternion).premultiply(_q); // the joint's new world rotation
        o.quaternion.copy(_q.copy(pq).invert().multiply(j.wq)); j.lastOut.copy(o.quaternion);
        _m2.copy(_m); _m.compose(o.position, o.quaternion, o.scale).premultiply(_m2); pq = j.wq; // this joint's new world matrix is its child's parent matrix
      }
      ch.fresh = false;
    }
  }
}
