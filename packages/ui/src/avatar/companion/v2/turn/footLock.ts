/**
 * The foot lock: the authoring pipeline's `FootLock` (its footlock.js), ported, not
 * redesigned. A foot on the ground is held where it was put down by bending its own leg (two joints; the end joint keeps
 * its world rotation) until the clip lifts it; standing (`idle`) a held foot left away from its stand steps home; in a
 * turn on the spot (`spin`) the feet stay held while the body turns over them, and each steps on when it is left behind,
 * a diagonal pair together on four legs. `restore()` runs before the mixer, `apply(dt)` after the finished pose.
 *
 * Try 4's items 1 to 3 (body.js wrapped them round the authoring pipeline's lock; here they are inside it):
 *   1. `plan()`: a turning step lands where its spot will be `stanceHalfSeconds` after it lands, in a straight line
 *      over the floor from where it lifted (the lock's own aim was the tangent at lift-off).
 *   2. `bend()` with `drop.bendTries`: the bend is made again with the miss taken off the asking (the two-turn bend
 *      misses 7 to 30 mm on a deep fold); with the drop, the body's come-down is added and a stepping paw keeps its lift.
 *   3. `planning()`: a planned step still in the air keeps the turn's stepping (the caller keeps `spin` set).
 *
 * Nakama's differences: lengths are the authoring pipeline's metres times `unit` (Nakama's world units per metre of the authoring pipeline: the depth scale);
 * the floor is level (the authoring pipeline's slope carry is not here). `swingOf` (card C2) is set only while the stride lock moves the body.
 */
import * as THREE from 'three';
import type { DropData, FootLockData, LegData, StepData } from './table.ts';

const A = new THREE.Vector3(), B = new THREE.Vector3(), Cc = new THREE.Vector3(), T = new THREE.Vector3(), p = new THREE.Vector3();
const ab = new THREE.Vector3(), ac = new THREE.Vector3(), at = new THREE.Vector3(), ax0 = new THREE.Vector3(), ax1 = new THREE.Vector3(), v = new THREE.Vector3();
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qe = new THREE.Quaternion(), qi = new THREE.Quaternion(), r0 = new THREE.Quaternion(), r1 = new THREE.Quaternion(), r2 = new THREE.Quaternion();
const dA = new THREE.Vector3(), dC = new THREE.Vector3(), want = new THREE.Vector3(), got = new THREE.Vector3(), ask = new THREE.Vector3(), pP = new THREE.Vector3();
const k0 = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)), angle = (x: number) => Math.acos(clamp(x, -1, 1));

interface Step { t: number; from: THREE.Vector3; to: THREE.Vector3 }
interface Leg {
  upper: THREE.Object3D; lower: THREE.Object3D; end: THREE.Object3D; foot: THREE.Object3D;
  contacts: { bone: THREE.Object3D; y: number }[];
  held: boolean; step: Step | null; at: THREE.Vector3; d: THREE.Vector3; aim?: THREE.Vector3;
  keep: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion]; bent: boolean;
  plan: { st: Step; x: number; z: number } | null;
  /** Its contact's place in the gait tables (card C2), and where the held paw is in the body's own frame (`startFit`). */
  index: number; atBody?: THREE.Vector3;
}
/** A turn on the spot: radians a second, and the point it turns about (world). */
export interface Spin { w: number; x: number; z: number }

export class FootLock {
  readonly legs: Leg[];
  on: boolean;
  /** Standing still: held feet away from their stand step home. */
  idle = false;
  spin: Spin | null = null;
  /** The "on the ground" tolerance, in the authoring pipeline's metres (the slide meter's; while only the lean holds, LifeLayer's 12 mm). */
  lift: number;
  /** Nakama's world units per metre of the authoring pipeline (the depth scale); every length in `cfg` is multiplied by it. */
  unit = 1;
  /** How far the body has come down for the drop, world units (the ground is judged as if it had not). */
  dropNow = 0;
  most = 0; short = 0; settles = 0;

  /**
   * bones: the model's joints by name; standY: each contact joint's height in the stand, world units at `unit` 1, by
   * name; groundAt: the floor's height under a point.
   */
  constructor(readonly cfg: FootLockData, legs: LegData[], bones: Record<string, THREE.Object3D>, standY: Record<string, number>, lift: number, private readonly groundAt: () => number, private readonly node: THREE.Object3D, readonly drop: DropData | null = null) {
    this.on = cfg.on; this.lift = lift;
    this.legs = legs.map((l) => ({
      upper: bones[l.upper]!, lower: bones[l.lower]!, end: bones[l.end]!, foot: bones[l.contacts[0]!]!,
      contacts: l.contacts.map((n) => ({ bone: bones[n]!, y: standY[n]! })),
      held: false, step: null, at: new THREE.Vector3(), d: new THREE.Vector3(),
      keep: [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()], bent: false, plan: null, index: 0,
    }));
  }

  /** The gait's own table (card C2, the stride lock's `swing`): how far through its swing contact i is, or -1 planted. Null: none. */
  swingOf: ((i: number) => number) | null = null;
  /** The authoring pipeline's `swingLift`: a swinging paw is lifted through its swing, so a paw the clip only skims forward is seen to step. */
  swingLift(sw: number): number { const s = this.cfg.swing; return (s.liftMm / 1000) * this.unit * clamp(Math.sin(Math.PI * sw) / Math.sin(Math.PI * s.shoulder), 0, 1); }

  /** Before the mixer: the joints as the clips left them. */
  restore(): void { for (const L of this.legs) if (L.bent) { L.upper.quaternion.copy(L.keep[0]); L.lower.quaternion.copy(L.keep[1]); L.end.quaternion.copy(L.keep[2]); L.bent = false; } }
  /** Every foot is where the body has it, near enough (the authoring pipeline's mm), and none is in the middle of a step. */
  home(withinMm: number): boolean { return this.legs.every((L) => !L.step && L.d.length() <= (withinMm / 1000) * this.unit); }
  clear(): void { for (const L of this.legs) { L.held = false; L.step = null; L.d.set(0, 0, 0); L.plan = null; } this.most = 0; }
  /** Item 3: a planned turning step is still in the air. */
  planning(): boolean { return this.legs.some((L) => !!L.step && L.plan?.st === L.step); }

  /**
   * Item 1 (body.js `planSteps`): each turning step is given two points fixed in the world, where the paw lifted and
   * where its spot will be `stanceHalfSeconds` after it lands (the body's turn run forward about the turning point by
   * `yawAhead(a, b)`, radians between a and b seconds from now); the offsets the lock eases between are rewritten from them.
   */
  plan(yawAhead: (a: number, b: number) => number, stanceHalfSeconds: number): void {
    const s = this.spin; if (!s) return;
    const S2 = this.cfg.turnStep;
    this.node.updateMatrixWorld(true);
    for (const L of this.legs) {
      const st = L.step; if (!st) { L.plan = null; continue; }
      L.foot.getWorldPosition(pP);
      if (L.plan?.st !== st) L.plan = { st, x: pP.x + st.from.x, z: pP.z + st.from.z };
      const a = yawAhead(0, (1 - st.t) * S2.seconds + stanceHalfSeconds), ca = Math.cos(a), sa = Math.sin(a), rx = pP.x - s.x, rz = pP.z - s.z;
      st.to.set(s.x + rx * ca + rz * sa - pP.x, 0, s.z - rx * sa + rz * ca - pP.z); st.from.set(L.plan.x - pP.x, 0, L.plan.z - pP.z);
    }
  }

  /** After the mixer, on the finished pose. */
  apply(dt: number): void {
    this.node.updateMatrixWorld(true);
    const u = this.unit, reach = (this.cfg.maxReachMm / 1000) * u, S: StepData = this.spin ? this.cfg.turnStep : this.cfg.settle, ground = this.groundAt() - this.dropNow;
    if (this.on && (this.idle || this.spin)) {
      const aim = (L: Leg) => { const to = new THREE.Vector3(); if (this.spin?.w) { L.foot.getWorldPosition(p); to.set(this.spin.w * (p.z - this.spin.z), 0, -this.spin.w * (p.x - this.spin.x)).multiplyScalar(S.leadSeconds || 0); } return to; };
      const off = (L: Leg) => (L.step || !L.held ? 0 : Math.hypot(L.d.x - (L.aim = aim(L)).x, L.d.z - L.aim.z));
      const busy = this.legs.filter((L) => L.step), most = this.spin && this.legs.length === 4 ? 2 : 1, beyond = (S.beyondMm / 1000) * u;
      const go = (L: Leg) => { L.step = { t: 0, from: L.d.clone(), to: L.aim! }; this.settles++; };
      if (!busy.length) {
        let next: Leg | null = null, by = beyond;
        for (const L of this.legs) { const o = off(L); if (o > by) { next = L; by = o; } }
        if (next) { go(next); if (most === 2) { const pair = this.legs[3 - this.legs.indexOf(next)]!; if (off(pair) > beyond * 0.4) go(pair); } } // the diagonal pair lifts together
      }
    }
    const lift = this.lift * u;
    for (const L of this.legs) {
      let down = false;
      if (this.on) for (const c of L.contacts) { c.bone.getWorldPosition(p); if (p.y - ground <= c.y * u + lift) { down = true; break; } }
      const sw = this.swingOf ? this.swingOf(L.index) : -1; // the gait's own table says this foot is swinging: then it is not held, however low it swings
      const peel = sw >= 0 && sw < this.cfg.swing.holdUntil && L.held && !L.step; // it goes up before it goes forward: held on its spot through the first part of the lift
      if (sw >= 0) down = peel;
      L.foot.getWorldPosition(p);
      if (L.step && down) { // the step: the correction eased to nothing along a low arc
        const st = L.step; st.t = Math.min(1, st.t + dt / S.seconds); const k = st.t * st.t * (3 - 2 * st.t);
        L.d.lerpVectors(st.from, st.to, k); L.d.y = (S.liftMm / 1000) * u * Math.sin(Math.PI * st.t);
        if (st.t >= 1) { L.step = null; L.d.copy(st.to); L.held = true; L.at.set(p.x + L.d.x, 0, p.z + L.d.z); }
      } else if (down) {
        L.step = null;
        if (!L.held) { L.held = true; L.at.set(p.x + L.d.x, 0, p.z + L.d.z); }
        L.d.set(L.at.x - p.x, 0, L.at.z - p.z);
        const r = L.d.length(); if (r > reach) { L.d.multiplyScalar(reach / r); L.at.set(p.x + L.d.x, 0, p.z + L.d.z); } // the hold gives way
        this.most = Math.max(this.most, L.d.length()); if (peel) L.d.y = this.swingLift(sw);
      } else {
        L.held = false; L.step = null; L.d.multiplyScalar(dt ? Math.exp(-dt / this.cfg.releaseSeconds) : 1);
        if (sw >= 0) L.d.y = this.swingLift(sw); // and it is lifted through the swing
      }
      if (L.d.lengthSq() > 1e-10) this.bend(L);
    }
    if (this.dropNow) for (const L of this.legs) if (!L.bent) this.bend(L); // a paw the lock is not holding stays on the floor too
  }

  /**
   * Item 2 (body.js's bend wrapper): in a turn, or with the body come down, the drop is added to the asking, a stepping
   * paw keeps at least `liftAtLeastMm` of its lift and stays `liftKeepsMm` under its leg's top joint, and the two-turn bend
   * is made again up to `bendTries` times with the miss taken off. Otherwise the authoring pipeline's own bend for the lock.
   */
  bend(L: Leg): void {
    const D = this.drop;
    if (!D || (!this.dropNow && !this.spin)) { this.bendOnce(L); return; }
    const u = this.unit, d0 = ask.copy(L.d), n = D.bendTries ?? 1;
    L.d.y += this.dropNow;
    if (D.liftKeepsMm && d0.y > 0) { L.upper.getWorldPosition(dA); L.end.getWorldPosition(dC); L.d.y = Math.max(this.dropNow + Math.min(d0.y, ((D.liftAtLeastMm ?? 0) / 1000) * u), Math.min(L.d.y, dA.y - dC.y - (D.liftKeepsMm / 1000) * u)); }
    if (n > 1) {
      L.end.getWorldPosition(want).add(L.d);
      const s0 = this.short;
      for (let i = 0; i < n; i++) {
        this.short = 0; this.bendOnce(L);
        if (i === 0) for (let j = 0; j < 3; j++) k0[j]!.copy(L.keep[j]!);
        L.end.getWorldPosition(got); const miss = got.distanceTo(want);
        if (miss < 1e-4 * u || i === n - 1) { this.short = Math.max(s0, miss); break; }
        L.upper.quaternion.copy(k0[0]!); L.lower.quaternion.copy(k0[1]!); L.end.quaternion.copy(k0[2]!); L.upper.updateMatrixWorld(true); L.d.add(want).sub(got);
      }
      for (let j = 0; j < 3; j++) L.keep[j]!.copy(k0[j]!);
    } else this.bendOnce(L);
    L.d.copy(d0);
  }

  /** The authoring pipeline's lock bend: two joints (upper, lower) turned so the end joint moves by L.d; the paw keeps the way it faces. */
  private bendOnce(L: Leg): void {
    L.keep[0].copy(L.upper.quaternion); L.keep[1].copy(L.lower.quaternion); L.keep[2].copy(L.end.quaternion); L.bent = true;
    L.upper.getWorldPosition(A); L.lower.getWorldPosition(B); L.end.getWorldPosition(Cc); T.copy(Cc).add(L.d);
    L.upper.getWorldQuaternion(qa); L.lower.getWorldQuaternion(qb); L.end.getWorldQuaternion(qe);
    const lab = B.distanceTo(A), lcb = Cc.distanceTo(B), lat = clamp(T.distanceTo(A), 1e-4, lab + lcb - 1e-4);
    ab.subVectors(B, A).normalize(); ac.subVectors(Cc, A).normalize(); at.subVectors(T, A).normalize();
    const acab0 = angle(ac.dot(ab)), babc0 = angle(v.subVectors(A, B).normalize().dot(p.subVectors(Cc, B).normalize())), acat0 = angle(ac.dot(at));
    const acab1 = angle((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)), babc1 = angle((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb));
    ax0.crossVectors(ac, ab); if (ax0.lengthSq() < 1e-10) ax0.set(1, 0, 0).applyQuaternion(this.node.quaternion); ax0.normalize();
    ax1.crossVectors(ac, at); if (ax1.lengthSq() < 1e-12) ax1.copy(ax0); ax1.normalize();
    qi.copy(qa).invert();
    r0.setFromAxisAngle(v.copy(ax0).applyQuaternion(qi), acab1 - acab0);
    r2.setFromAxisAngle(v.copy(ax1).applyQuaternion(qi), acat0);
    r1.setFromAxisAngle(v.copy(ax0).applyQuaternion(qi.copy(qb).invert()), babc1 - babc0);
    L.upper.quaternion.multiply(r0.multiply(r2)); L.lower.quaternion.multiply(r1);
    L.upper.updateMatrixWorld(true);
    L.lower.getWorldQuaternion(qb); L.end.quaternion.copy(qb.invert().multiply(qe)); L.end.updateMatrixWorld(true);
    this.short = Math.max(this.short, L.end.getWorldPosition(v).distanceTo(T));
  }
}
