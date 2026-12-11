/**
 * The stepped turn on the spot, carried from the authoring pipeline, not redesigned:
 *   the turn     the stride lock's `turn` state (controller.js, `stepTurn` with `clipBelowDeg` 999): the body is turned
 *                at `degPerSecond`, eased over `easeDeg` at each end, about its origin (see `about`); the set's turn clip
 *                plays once over the whole turn as a gesture (weight `s * smooth(min(phi, 1 - phi) / turnEdge)`); then
 *                a tidy of at most `tidySeconds` while the last feet step home.
 *   the face     body.js `faceOnLock`: a turn to a heading, then the feet step home (`homeMm`, `homeSeconds`) before
 *                the body is handed back to its clips.
 *   the feet     the foot lock (footLock.ts) holds them and steps them round (`spin`), its landing aimed with the turn
 *                rate read `aimAhead` seconds on (body.js `rateAhead`), each step planned (`plan`), the leg bent again
 *                with its miss taken off, and the body brought down by what the planted paws need (`drop`).
 *   the lead     body.js `leadApply`: head and neck toward the goal first, the chest after, hips and tail trailing.
 *   standing     while LifeLayer's lean holds the paws, the lock holds them, and its tolerance is
 *                `LifeLayer.liftToleranceMm` (12 mm against 4.5): read in `after()`.
 * Ground travel is the clip cards' unless the engine runs the stride lock (card C2, `driver`): its feet are this foot lock.
 *
 * Nakama's differences from the authoring pipeline: the gesture is laid over Nakama's own base action (the authoring pipeline's stride lock owned the
 * weights of its own layers); the actor is turned directly (the authoring pipeline pinned the kit's settle), about its origin and not the middle of its feet (`about`); lengths are the authoring pipeline's
 * metres times the node's world scale (the depth scale); no slope; no stride-lock walk (`intoWalk` is card C2's).
 */
import * as THREE from 'three';
import type { CompanionManifest } from '@nakama/contracts/companion';
import type { Animator } from '../animator.ts';
import { FootLock } from './footLock.ts';
import { SlideMeter } from './slide.ts';
import { merge, type FootLockData, type StepTurnData, type TurnSet, type TurnTable } from './table.ts';

const D2R = Math.PI / 180;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (k: number) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const v = new THREE.Vector3(), w = new THREE.Vector3(), dA = new THREE.Vector3(), dB = new THREE.Vector3(), dC = new THREE.Vector3(), dP = new THREE.Vector3();
const lUp = new THREE.Vector3(), lQ = new THREE.Quaternion(), lR = new THREE.Quaternion();

/** What the turn needs of the body: its actor, its animator, its base loop and whether it can be turned now. */
interface TurnBody {
  readonly actor: { x: number; y: number; z: number; yaw: number };
  readonly animator: Animator;
  readonly director: { queue: string[]; react: unknown };
  readonly clipName: string;
  /** `held`: a settle walked on the feet (card C2b): the foot lock holds and steps the paws while it runs. */
  readonly settle: { held?: unknown } | null;
}

/** The life layer, as the turn reads it. */
interface TurnLife { readonly L: { holding: boolean }; liftToleranceMm(lockMm: number, locked: boolean): number }

interface TurnState { role: 'left' | 'right'; phi: number; s: number; total: number; done: number; tidy?: number }

/**
 * Card C2: the stride lock (gait/travel.ts) while it has the body. The lead, the foot lock's spin, the drop, the swing
 * table and the meter then follow the authoring pipeline's lock (body.js update): its stepped turn, its carry into the walk, its tag.
 */
export interface TurnDriver {
  readonly active: boolean;
  /** The lock stands (its feet settle home). */
  readonly idle: boolean;
  /** Its turn in hand: a stepped turn has `total` and `done`. */
  readonly turn: { total?: number; done?: number; tidy?: number } | null;
  readonly yawRate: number;
  /** T3: the rest of a turn made while the walk starts. */
  readonly carry: { on: boolean; w: number; rem: number };
  readonly wantsAtBody: boolean;
  swing(i: number): number;
  tag(): string;
}

export class StepTurn {
  readonly hold: FootLock;
  readonly meter: SlideMeter;
  /** The middle of the feet in the stand, node-local (x across, z forward). */
  readonly pivot: [number, number];
  readonly set: TurnSet;
  readonly stepCfg: StepTurnData;
  readonly lockCfg: FootLockData;
  /** The turn in hand (null between turns). */
  turn: TurnState | null = null;
  yawRate = 0;
  /** The drop, world units (and the most it reached). */
  readonly drop = { now: 0, most: 0, w: 0 };
  /** Turns begun, and the longest a face waited. */
  turns = 0;
  private task: ((dt: number) => boolean) | null = null;
  private locked = false;
  private readonly gest: Record<'left' | 'right', THREE.AnimationAction>;
  private readonly durs: Record<'left' | 'right', number>;
  private readonly base: string;
  private readonly lead: { hips?: THREE.Object3D; spine: THREE.Object3D[]; neck: THREE.Object3D[]; tail: THREE.Object3D[]; keep: { o: THREE.Object3D; q: THREE.Quaternion }[] } | null;
  private readonly LV = { head: 0, chest: 0, hips: 0, tail: 0, dirty: false };
  private readonly REACH: number;
  /**
   * What the body turns about. The authoring pipeline turns about the middle of its feet (`feet`); Nakama turns about its origin
   * (`origin`, the default), because its origin is the place the stage plans from: its depth strip, its roam bounds and
   * its marks. Turned about the feet, the dragon's origin (0.163 m behind them) was carried 0.16 m across and 0.2 m off
   * its depth strip by a quarter turn, and the stage refused the place after it. The foot lock steps the paws round it.
   */
  about: 'feet' | 'origin' = 'origin';
  /** Card C2: the stride lock, when the companion travels on it (null: its travel is the clip cards'). */
  driver: TurnDriver | null = null;

  constructor(readonly table: TurnTable, set: TurnSet, man: CompanionManifest, clips: ReadonlyMap<string, THREE.AnimationClip>, private readonly mixer: THREE.AnimationMixer, bones: Record<string, THREE.Object3D>, private readonly node: THREE.Object3D, private readonly body: TurnBody) {
    this.set = set; this.base = man.base;
    const cast = merge(table.cast, set.cast ?? {});
    this.lockCfg = { ...cast.footLock, settle: { ...cast.footLock.settle }, turnStep: { ...cast.footLock.turnStep } };
    this.stepCfg = cast.stepTurn as StepTurnData;
    this.REACH = this.lockCfg.maxReachMm;
    // what the stand's own feet say (once, at load): each contact's height and place, node-local
    const feet = table.contacts, P = this.sample(clips.get(man.base)!, feet, cast.samples);
    const standY = P.map((p) => mean(p.map((q) => q[1]))), standAt = P.map((p) => [mean(p.map((q) => q[0])), mean(p.map((q) => q[2]))] as const);
    this.pivot = [mean(standAt.map((s) => s[0])), mean(standAt.map((s) => s[1]))];
    const lift = cast.contact.meterMm / 1000, groundAt = () => this.groundY();
    this.hold = new FootLock(this.lockCfg, table.legs, bones, Object.fromEntries(feet.map((n, i) => [n, standY[i]!])), lift, groundAt, node, set.drop ?? null);
    this.meter = new SlideMeter(feet.map((n) => bones[n]!), standY, lift, groundAt);
    const own = (n: string) => { const c = clips.get(n)!.clone(); c.name = `${n}@turn`; const a = mixer.clipAction(c); a.setEffectiveTimeScale(0); a.setEffectiveWeight(0); a.play(); return a; };
    this.gest = { left: own(set.clips.left), right: own(set.clips.right) };
    this.durs = { left: this.gest.left.getClip().duration, right: this.gest.right.getClip().duration };
    const L = set.lead;
    this.lead = L ? { hips: bones[L.hips], spine: L.spine.map((n) => bones[n]!).filter(Boolean), neck: L.neck.map((n) => bones[n]!).filter(Boolean), tail: L.tail.map((n) => bones[n]!).filter(Boolean), keep: [] } : null;
    if (this.lead) this.lead.keep = [this.lead.hips, ...this.lead.spine, ...this.lead.neck, ...this.lead.tail].filter((o): o is THREE.Object3D => !!o).map((o) => ({ o, q: o.quaternion.clone() }));
  }

  /** The authoring pipeline's `sampleFeet`: each contact's place in the node's frame at `count` moments of a loop. */
  private sample(clip: THREE.AnimationClip, feet: string[], count: number): [number, number, number][][] {
    const own = clip.clone(); own.name = `${clip.name}@feet`;
    const a = this.mixer.clipAction(own), keep = this.body.animator.action, kw = keep?.getEffectiveWeight() ?? 0, kt = keep?.time ?? 0, dur = own.duration;
    keep?.setEffectiveWeight(0); a.play(); a.setEffectiveTimeScale(0); a.setEffectiveWeight(1);
    const bones = feet.map((n) => this.node.getObjectByName(n)!), P = feet.map(() => [] as [number, number, number][]);
    for (let k = 0; k < count; k++) {
      a.time = Math.min((dur * k) / count, dur - 1e-5); this.mixer.update(0); this.node.updateMatrixWorld(true);
      bones.forEach((b, i) => { b.getWorldPosition(v); this.node.worldToLocal(v); P[i]!.push([v.x, v.y, v.z]); });
    }
    a.stop(); this.mixer.uncacheAction(own);
    if (keep) { keep.setEffectiveWeight(kw); keep.time = kt; this.mixer.update(0); }
    return P;
  }

  /** World units per metre of the authoring pipeline now (the node's world scale: the depth scale). */
  unit(): number { return this.node.getWorldScale(v).y; }
  /** Node-local metres to the actor's own units (the node's scale in its parent). */
  private local(): number { return this.node.scale.y; }
  /** The floor under the body, world. */
  private groundY(): number { const a = this.body.actor; v.set(a.x, a.y, a.z); return this.node.parent ? this.node.parent.localToWorld(v).y : v.y; }

  /** A face is done within this (`ground.faceWithinDeg`), radians; standing, it turns again past `look.refaceDeg`. */
  get within(): number { return this.table.ground.faceWithinDeg * D2R; }
  get refaceRad(): number { return this.table.look.refaceDeg * D2R; }
  /** How far a heading is off the nose, radians. */
  off(yawOf: () => number): number { return Math.abs(wrap(yawOf() - this.body.actor.yaw)); }

  /** A face or a turn is under way: the body is the turn's. */
  get busy(): boolean { return this.task !== null; }
  /** The middle of the feet, in the actor's space. */
  feetMiddle(): { x: number; z: number } {
    const a = this.body.actor, k = this.local(), [px, pz] = this.pivot, c = Math.cos(a.yaw), s = Math.sin(a.yaw);
    return { x: a.x + (px * c + pz * s) * k, z: a.z + (-px * s + pz * c) * k };
  }

  /** The body can be handed to a turn: standing in its base, nothing asked, no fade, no alert, no settle. */
  ready(): boolean {
    const b = this.body;
    return b.clipName === this.base && !b.director.queue.length && !b.animator.fade && !b.director.react && !b.settle && !this.driver?.active;
  }

  /**
   * body.js `faceOnLock`: turn on the spot to the heading `yawOf` gives (read once, as the turn begins), then let the
   * last feet step home. Within `ground.faceWithinDeg` it is already there. False: not begun (not ready, or there).
   */
  face(yawOf: () => number): boolean {
    if (this.task || !this.ready()) return false;
    const within = this.table.ground.faceWithinDeg * D2R, a = this.body.actor;
    const err = wrap(yawOf() - a.yaw);
    if (Math.abs(err) <= within) return false;
    this.locked = true; this.turns++;
    this.start(err);
    let st = 2, t = 0;
    const S = this.set;
    this.task = (dt) => {
      t += dt;
      if (st === 2) { if (this.turn && t < 8) return false; this.turn = null; st = 3; t = 0; }
      if (!this.hold.home(S.homeMm ?? 6) && t < (S.homeSeconds ?? 0.4)) return false; // the last feet step home before the body is handed back to its clips
      return true;
    };
    return true;
  }

  /** The stride lock's stepped turn begins (controller.js: `clipBelowDeg` 999, so always the stepped turn). */
  private start(err: number): void {
    const T = this.stepCfg;
    this.turn = { role: err > 0 ? 'left' : 'right', phi: 0, s: Math.min(1, Math.abs(err) / (T.gestureDeg * D2R)), total: err, done: 0 };
  }

  /** Let go: the base action is the body's again, the feet are let go. */
  private end(): void {
    this.task = null; this.turn = null; this.locked = false; this.yawRate = 0;
    this.gest.left.setEffectiveWeight(0); this.gest.right.setEffectiveWeight(0);
    const b = this.body.animator.action;
    if (b && this.body.clipName === this.base && !this.body.animator.fade) b.setEffectiveWeight(1);
    this.hold.restore(); this.hold.clear();
  }

  /** One frame, before the mixer: the face's task, the turn and the pose's weights. An alert or a clip asked ends it. */
  step(dt: number): void {
    if (!this.task || !dt) return;
    if (this.body.director.react || this.body.clipName !== this.base) { this.end(); return; }
    if (this.task(dt)) { this.end(); return; }
    this.update(dt);
    this.write();
  }

  /** controller.js `update`, its stepped-turn branch, and the turn about `about` (Nakama: its origin; the authoring pipeline: the middle of the feet). */
  private update(dt: number): void {
    const t = this.turn, a = this.body.actor; let dyaw = 0;
    if (t) {
      const P = this.stepCfg, all = Math.abs(t.total), left = all - t.done;
      if (left > 1e-5) { const d = Math.min(left, P.degPerSecond * D2R * clamp(Math.min(t.done + 0.02, left + 0.02) / (P.easeDeg * D2R), 0.2, 1) * dt); t.done += d; t.phi = t.done / all; dyaw = Math.sign(t.total) * d; }
      else if ((t.tidy = (t.tidy ?? 0) + dt) > P.tidySeconds || (t.tidy > 0.1 && this.hold.home(this.lockCfg.turnStep.beyondMm))) this.turn = null; // the last feet step home
    }
    if (dyaw && this.about === 'origin') a.yaw = wrap(a.yaw + dyaw);
    else if (dyaw) {
      const k = this.local(), [px, pz] = this.pivot, s = Math.sin(a.yaw), c = Math.cos(a.yaw);
      a.yaw = wrap(a.yaw + dyaw);
      const s2 = Math.sin(a.yaw), c2 = Math.cos(a.yaw);
      a.x += (px * c + pz * s - (px * c2 + pz * s2)) * k; a.z += (-px * s + pz * c - (-px * s2 + pz * c2)) * k;
    }
    this.yawRate = dyaw / dt;
  }

  /** controller.js `write`: the turn clip at its share, over the base. */
  private write(): void {
    const t = this.turn, b = this.body.animator.action;
    let wt = 0;
    for (const r of ['left', 'right'] as const) {
      const g = this.gest[r];
      if (t && t.role === r) { wt = t.s * smooth(Math.min(t.phi, 1 - t.phi) / this.table.cast.turnEdge); g.setEffectiveWeight(wt); g.time = Math.min(t.phi * this.durs[r], this.durs[r] - 1e-4); }
      else g.setEffectiveWeight(0);
    }
    b?.setEffectiveWeight(1 - wt);
  }

  /** The angle still to turn, signed radians. */
  private rem(): number {
    const D = this.driver?.active ? this.driver : null, t = this.turn ?? (D?.turn?.total !== undefined ? D.turn : null);
    if (D?.carry.rem) return D.carry.rem; // T3: what the carry still has to turn
    return t ? Math.sign(t.total!) * (Math.abs(t.total!) - t.done!) : 0;
  }
  /** The stepped turn in hand: the face's, or the lock's. */
  private cur(): { total?: number; done?: number; tidy?: number } | null { const D = this.driver; return this.turn ?? (D?.active && D.turn?.total !== undefined ? D.turn : null); }

  /** body.js `yawAhead`: how far the body will have turned between a and b seconds from now (the turn's own easing run forward). */
  yawAhead(a: number, b: number): number {
    const P = this.stepCfg, t = this.cur(), h = 1 / 120, D = this.driver?.active ? this.driver : null;
    let done: number, left: number, sign: number, sum = 0;
    if (t) { if (t.tidy !== undefined) return 0; done = t.done!; left = Math.abs(t.total!) - t.done!; sign = Math.sign(t.total!); }
    else if (D?.carry.on) { done = 9; left = Math.abs(D.carry.rem); sign = Math.sign(D.carry.rem); } else return 0;
    for (let x = 0; x < b - 1e-9; x += h) { const d = left > 1e-5 ? Math.min(left, P.degPerSecond * D2R * clamp(Math.min(done + 0.02, left + 0.02) / (P.easeDeg * D2R), 0.2, 1) * h) : 0; done += d; left -= d; if (x >= a - 1e-9) sum += d; }
    return sign * sum;
  }

  /** Before the mixer (and before the life layer's own restore): the joints as the clips left them. */
  restore(): void {
    this.hold.restore();
    if (this.LV.dirty && this.lead) { for (const k of this.lead.keep) k.o.quaternion.copy(k.q); this.LV.dirty = false; }
  }

  /**
   * After the finished pose (the life layer's after): the lead, the foot lock (held, stepping, the drop) and the slide
   * meter. `life`: the Idle life layer, whose lean holds the paws standing and whose `liftToleranceMm` is the lock's
   * tolerance then (the stand fix).
   */
  after(dt: number, life: TurnLife | null, moved: number): void {
    if (!dt) return;
    const D = this.driver?.active ? this.driver : null, t = this.cur(), S = this.set, hold = this.hold, u = this.unit();
    const locked = this.locked || !!D || !!this.body.settle?.held, rate = D ? D.yawRate : this.yawRate;
    if (this.lead && S.lead) this.leadApply(dt, locked ? this.rem() : 0, locked ? rate : 0);
    hold.unit = u;
    hold.on = locked || !!life?.L.holding; hold.idle = locked && (D ? D.idle : !t);
    hold.swingOf = D ? (i) => D.swing(i) : null; // the gait's own table says when a paw swings
    hold.lift = (life ? life.liftToleranceMm(this.table.cast.contact.meterMm, locked) : this.table.cast.contact.meterMm) / 1000;
    const wNow = t ? (t.tidy !== undefined ? 0 : rate) : D?.carry.on ? D.carry.w : 0; this.drop.w = wNow;
    const AH = S.aimAhead, PL = S.plan;
    if (hold.on && (t || (D?.carry.on && (D.carry.w || PL)) || (PL && hold.planning()))) {
      const a = this.body.actor, m = this.about === 'feet' ? this.feetMiddle() : a; w.set(m.x, a.y, m.z); if (this.node.parent) this.node.parent.localToWorld(w);
      hold.spin = { w: AH ? this.yawAhead(AH[0], AH[1]) / (AH[1] - AH[0]) || 1e-9 : wNow, x: w.x, z: w.z };
    } else hold.spin = null;
    if (S.maxReachMm) this.lockCfg.maxReachMm = hold.spin ? S.maxReachMm : this.REACH; // a turning body's feet are left further behind before they step
    if (S.drop) { this.dropStep(dt, u); if (this.drop.now) { this.node.position.y -= (this.drop.now / u) * this.local(); this.node.updateMatrixWorld(true); } }
    hold.dropNow = this.drop.now;
    if (PL) hold.plan((a, b) => this.yawAhead(a, b), PL.stanceHalfSeconds);
    hold.apply(dt);
    if (D?.wantsAtBody) for (const L of hold.legs) this.node.worldToLocal((L.atBody ??= new THREE.Vector3()).copy(L.at)); // the startFit reads the held paws in the body's frame
    this.node.updateMatrixWorld(true);
    this.meter.unit = u;
    this.meter.sample(dt, D ? D.tag() : t ? 'turn in place' : locked ? 'idle' : 'rest', moved);
  }

  /** body.js `dropStep`: the body comes down by what the held paws need to stay within reach, and never rises while turning. */
  private dropStep(dt: number, u: number): void {
    const D = this.set.drop!, hold = this.hold, LK = this.driver?.active ? this.driver : null, turning = (this.locked || !!LK) && hold.on, reachMax = (this.lockCfg.maxReachMm / 1000) * u, DR = this.drop;
    const turnNow = !!this.cur() || !!LK?.carry.on; // only a turn asks for the drop: a plain walk and a run are left as they were
    let need = 0;
    this.node.updateMatrixWorld(true);
    if (turning && (turnNow || hold.spin)) for (const L of hold.legs) {
      if (!L.held || L.step) continue;
      L.upper.getWorldPosition(dA); L.lower.getWorldPosition(dB); L.end.getWorldPosition(dC); L.foot.getWorldPosition(dP);
      let ox = L.at.x - dP.x, oz = L.at.z - dP.z;
      if (hold.spin && D.aheadSeconds) { ox -= DR.w * (dP.z - hold.spin.z) * D.aheadSeconds; oz += DR.w * (dP.x - hold.spin.x) * D.aheadSeconds; } // the body is down before it is needed
      const r = Math.hypot(ox, oz); if (r > reachMax) { ox *= reachMax / r; oz *= reachMax / r; }
      const len = (dA.distanceTo(dB) + dB.distanceTo(dC)) * D.reach, h2 = (dC.x + ox - dA.x) ** 2 + (dC.z + oz - dA.z) ** 2;
      need = Math.max(need, dA.y - dC.y - Math.sqrt(Math.max(0, len * len - h2)));
    }
    const want = clamp(need, 0, (D.maxMm / 1000) * u), held = turning && turnNow;
    DR.now += clamp(want - DR.now, held ? 0 : (-D.riseMmS / 1000) * u * dt, (D.dropMmS / 1000) * u * dt);
    if (DR.now < 1e-5 * u) DR.now = 0;
    DR.most = Math.max(DR.most, DR.now / u);
  }

  /** body.js `leadApply`: rem = the angle still to turn (signed radians), w = how fast the body turns now. */
  private leadApply(dt: number, rem: number, wr: number): void {
    const TL = this.set.lead!, LB = this.lead!, LV = this.LV;
    const to = (k: 'head' | 'chest' | 'hips' | 'tail', want: number, tau: number) => { LV[k] += (want - LV[k]) * (1 - Math.exp(-dt / tau)); };
    to('head', clamp(rem * TL.headGain, -TL.headMaxDeg * D2R, TL.headMaxDeg * D2R), TL.headSeconds); to('chest', clamp(rem * TL.chestGain, -TL.chestMaxDeg * D2R, TL.chestMaxDeg * D2R), TL.chestSeconds);
    to('hips', clamp(-wr * TL.hipsLagSeconds, -TL.hipsMaxDeg * D2R, TL.hipsMaxDeg * D2R), TL.hipsSeconds); to('tail', clamp(-wr * TL.tailLagSeconds, -TL.tailMaxDeg * D2R, TL.tailMaxDeg * D2R), TL.tailSeconds);
    if (Math.abs(LV.head) + Math.abs(LV.chest) + Math.abs(LV.hips) + Math.abs(LV.tail) < 2e-4) return;
    for (const k of LB.keep) k.q.copy(k.o.quaternion);
    LV.dirty = true; this.node.updateMatrixWorld(true);
    const yawBy = (o: THREE.Object3D | undefined, ang: number) => { if (!o || Math.abs(ang) < 1e-5) return; o.getWorldQuaternion(lQ).invert(); o.quaternion.multiply(lR.setFromAxisAngle(lUp.set(0, 1, 0).applyQuaternion(lQ), ang)); o.updateMatrixWorld(true); };
    const ns = LB.spine.length, nn = LB.neck.length, nt = LB.tail.length;
    yawBy(LB.hips, LV.hips); LB.spine.forEach((o, i) => yawBy(o, LV.chest / ns - (i ? 0 : LV.hips)));
    LB.neck.forEach((o) => yawBy(o, LV.head / nn)); LB.tail.forEach((o, i) => yawBy(o, (LV.tail * 2 * (i + 1)) / (nt * (nt + 1))));
  }
}
