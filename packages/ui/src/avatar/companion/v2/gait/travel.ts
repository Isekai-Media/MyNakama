/**
 * Ground travel on the stride lock: the authoring pipeline's `walk`/`go` verbs and the v6 turn's carry
 * into the walk (body.js, `intoWalk` with `startFit`), ported, not redesigned, round Nakama's own goals.
 *   take     a ground goal, standing quiet in the base: the fast gait if it is far enough (`ground.trotMinDist` /
 *            `runMinDist`), the lock taken, the goal handed to it. Far off the nose it steps round first (the lock's
 *            stepped turn), and under the turn's last `preDeg` the walk's pose comes in; with `carryDeg` left the walk
 *            starts on the start that fits the feet (`startFit`) and the rest of the turn is made as it starts.
 *   arrive   the lock stops on one of the walk's stop moments; the feet settle (`ground.settle`), the lock lets go, the
 *            stance's heading is faced on the spot (C1's stepped turn), then the goal's `then`.
 *   cut      a goal taken away or changed: the lock stops on the gait's next stop moment (at speed, a few strides on).
 *            An alert or a clip asked lets go at once. Too long (`far / slowest + giveUp`): it gives up.
 * The lock's feet are C1's foot lock (StepTurn's `hold`): StepTurn reads this as its `driver`.
 *
 * Nakama's differences: the goal's own `stop` is kept (no shorter than `ground.stop`); the stance's place is not slid
 * on to (only its heading is faced: a slide would drag the feet); the pivot is the origin; no slope, no `turnBias`.
 * Card C2b: an ordered (braked) goal stops short of its point (ruling a, strideLock.ts); one too short for the lock's
 * run (`ground.runMinDist`) and a take-off walk (`Goal.clips`, ruling c: the authoring pipeline hands no walk on to a flight) are the
 * clip cards'; `gaitClip` and `motion` are what the lock is doing, for the body's state and its leash (ruling b).
 */
import * as THREE from 'three';
import type { CompanionManifest } from '@nakama/contracts/companion';
import type { Animator } from '../animator.ts';
import { SETTLE_S, type Goal, type SettleSteps } from '../body.ts';
import type { StepTurn, TurnDriver } from '../turn/stepTurn.ts';
import { merge, type TurnSet, type TurnTable } from '../turn/table.ts';
import { alignPhase, makeLayers, rootMotion, sampleFeet, startOnLift, type Layers, type RootMotion } from './extract.ts';
import { StrideLock, wrap, type Align, type LockCfg, type Role } from './strideLock.ts';
import { gaitClips, type GaitTable, type IntoWalk } from './table.ts';

const D2R = Math.PI / 180;
/** body.js 251: a goal cut at speed runs on `runMinDist` times this ("a few strides on") to stop from the run. */
const CUT_AHEAD = 0.9;
/** body.js 148: the turn clip's gesture, fading under the walk, is gone below this weight. */
const GESTURE_GONE = 0.01;
/** body.js 162: the carried turn is done within this many radians of the goal's bearing. */
const CARRY_DONE_RAD = 0.004;
/** body.js 163: the carried turn's ease, `clamp((left + EASE_PAD_RAD) / easeDeg, EASE_FLOOR, 1)` of the turn's pace. */
const EASE_PAD_RAD = 0.02, EASE_FLOOR = 0.2;
/** A stance's place nearer than this (metres) is already reached: nothing is settled on. */
const PLACE_EPS_M = 1e-4;
/** A companion that lands stands at least this long before its feet can count as home (the lock's turn waits the same). */
const FEET_HOME_MIN_S = 0.1;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const sm = (k: number) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const val = (v: number | (() => number)) => (typeof v === 'function' ? v() : v);

/** What travel needs of the body. */
interface TravelBody {
  readonly actor: { x: number; y: number; z: number; yaw: number; speed: number; turn: number };
  readonly animator: Animator;
  readonly director: { queue: string[]; react: unknown };
  readonly clipName: string;
  readonly settle: { held?: unknown } | null;
  goal: Goal | null;
  /** The body's own settle on to a spot and heading (body.ts `settleOn`): false when the spot is out of its reach. `held`: walked on the feet. */
  settleOn(st: { x: number; z: number; yaw: number }, then: () => void, held?: SettleSteps): boolean;
}

type Fast = 'trot' | 'run';
interface Task { g: Goal; t: number; most: number; cut: boolean; done: boolean; settle: number }

export class GroundTravel implements TurnDriver {
  readonly lock: StrideLock;
  readonly layers: Layers;
  /** Every gait's table (walk, trot, run), and the set in play (`gaits.use`, null: the old gaits). */
  readonly tables: Partial<Record<'walk' | Fast, RootMotion>>;
  readonly clips: Partial<Record<'walk' | Fast, string>>;
  readonly use: string;
  readonly cfg: LockCfg;
  /** T3 (body.js): the turn into the walk. `fit`: the last start fitted to the feet. */
  readonly T3 = { into: false, carry: false, fix: false, pre: 0, w: 0, rem: 0, gest: null as { name: string; w: number; time: number } | null, phase: null as number | null, fit: null as { phase: number; agree: number; rms_mm: number; first: number } | null };
  /** Goals taken, arrived, cut and given up. */
  readonly n = { taken: 0, arrived: 0, cut: 0, stuck: 0 };
  private readonly alignOf: Partial<Record<Fast, Align>>;
  private readonly align: Align;
  private readonly IW: IntoWalk;
  private task: Task | null = null;
  private readonly TIP: number;
  private readonly base: string;
  private readonly loco: Partial<Record<'walk' | Fast, { clip: string }>>;

  constructor(readonly table: GaitTable, turnTable: TurnTable, set: TurnSet, private readonly turner: StepTurn, man: CompanionManifest, clips: ReadonlyMap<string, THREE.AnimationClip>, mixer: THREE.AnimationMixer, bones: Record<string, THREE.Object3D>, private readonly node: THREE.Object3D, private readonly body: TravelBody) {
    const cast = merge(turnTable.cast, set.cast ?? {}), feet = turnTable.contacts, lift = cast.contact.extractMm / 1000;
    this.layers = makeLayers(mixer, clips);
    const K = { mixer, node, bones, keep: body.animator.action };
    // where each foot stands (the base, sampled once): a start and a stop are cheapest nearest it
    const SP = sampleFeet(K, this.layers, man.base, feet, cast.samples, true).P, standAt = SP.map((p) => [mean(p.map((q) => q[0])), mean(p.map((q) => q[2]))] as [number, number]);
    // the contract's locomotion has walk and run; the trot role is the package's gait clip named `trot` (the authoring pipeline's character role)
    const loco: Partial<Record<'walk' | Fast, { clip: string }>> = { ...(man.locomotion.walk ? { walk: man.locomotion.walk } : {}), ...(man.locomotion.run ? { run: man.locomotion.run } : {}), ...(man.clips.some((c) => c.name === 'trot' && c.kind === 'gait') ? { trot: { clip: 'trot' } } : {}) };
    const pick = gaitClips(table, loco); this.use = pick.set ? table.gaits.use : 'old'; this.clips = pick.clips;
    this.tables = {};
    for (const r of ['walk', 'trot', 'run'] as const) {
      const name = pick.clips[r]; if (!name || !clips.has(name)) continue;
      const R = rootMotion(name, sampleFeet(K, this.layers, name, feet, cast.samples, true), { loop: true, straight: true, lift, tolerance: table.cast.contact.paceTolerance, stand: standAt });
      if (pick.set?.startOnLift && pick.set.clips[r]) startOnLift(R, standAt, pick.set.startOnLift);
      this.tables[r] = R;
    }
    const turnOf = (n: string) => rootMotion(n, sampleFeet(K, this.layers, n, feet, cast.samples, false), { loop: false, straight: false, lift });
    const W = this.tables.walk!;
    this.alignOf = {};
    for (const g of ['trot', 'run'] as const) {
      const G = this.tables[g]; if (!G) continue;
      const A = { 'walk>run': alignPhase(W, G), 'run>walk': alignPhase(G, W) }, sh = pick.set?.align?.[g];
      if (sh !== undefined) { A['walk>run'].shift = sh - Math.floor(sh); A['run>walk'].shift = 1 - sh - Math.floor(1 - sh); }
      this.alignOf[g] = A;
    }
    this.align = { ...(this.alignOf.run ?? this.alignOf.trot) };
    const step6 = { ...turner.stepCfg, tidySeconds: set.intoWalkTidySeconds ?? turner.stepCfg.tidySeconds }; // a turn before a walk hands over at once
    this.TIP = cast.turnInPlaceDeg;
    this.cfg = { ...table.cast, turnEdge: cast.turnEdge, turnInPlaceDeg: this.TIP, stepTurn: step6, footLock: { swing: turner.lockCfg.swing }, ...(table.ground.land ? { brakeOver: turner.lockCfg.settle.beyondMm / 1000 } : {}) };
    const RM = { walk: W, run: this.tables.run ?? this.tables.trot ?? W, turnLeft: turnOf(set.clips.left), turnRight: turnOf(set.clips.right) } as Record<Role, RootMotion>;
    const local = () => node.scale.y;
    this.lock = new StrideLock({ actor: body.actor, base: () => body.animator.action, unit: local }, RM, this.align, this.layers, this.cfg);
    this.lock.feetHome = () => turner.hold.home(turner.lockCfg.turnStep.beyondMm);
    turner.hold.legs.forEach((L, i) => { L.index = feet.indexOf(turnTable.legs[i]!.contacts[0]!); });
    this.IW = table.intoWalk; this.base = man.base; this.loco = loco;
    this.wrapLock();
  }

  // ── TurnDriver: what C1's StepTurn reads while the lock has the body ──
  get active(): boolean { return this.lock.active; }
  get idle(): boolean { return this.lock.st === 'idle'; }
  get turn() { return this.lock.turn; }
  get yawRate(): number { return this.lock.yawRate; }
  get carry() { return { on: this.T3.carry, w: this.T3.w, rem: this.T3.rem }; }
  swing(i: number): number { return this.lock.swing(i); }
  tag(): string { return this.lock.tag(); }
  /** The startFit wants where each held paw is in the body's frame, after the hold (body.js `L.atBody`). */
  get wantsAtBody(): boolean { return !!this.IW.startFit; }

  /** The gait role a goal's gait clip names (the companion's own walk, trot, run), or null: the clips keep it. */
  role(g: Goal, dist: number): 'walk' | Fast | null {
    const name = typeof g.gait === 'function' ? g.gait(dist) : g.gait, L = this.loco;
    for (const r of ['walk', 'trot', 'run'] as const) if (this.tables[r] && (L?.[r]?.clip ?? this.clips[r]) === name) return r;
    return null;
  }

  /**
   * This goal is one the lock walks (on the ground, one of its gaits). Not: a take-off walk (`clips`, ruling c), and an
   * ordered run too short for the lock to reach its run (`brake`, under `ground.runMinDist` plus the walk-up before it:
   * the lock's run starts on the walk and only while more than `runMinDist` is left; B5's order is run, never walked
   * the whole way, so the run clip keeps it). An unordered short run is the lock's: it walks it, on planted feet
   * (the OBS strip's short laps walk under the lock).
   */
  can(g: Goal): boolean {
    if (g.clips || (g.rest && g.rest !== this.base)) return false;
    const a = this.body.actor, dist = Math.hypot(val(g.x) - a.x, val(g.z) - a.z), r = this.role(g, dist);
    if (r === null) return false;
    return !(g.brake && r !== 'walk' && dist / this.node.scale.y <= this.fastMin(r) + this.walkUp());
  }
  /** The authoring pipeline's metres the walk covers before the lock's run may begin: its full speed through the start's fade and `walkBeforeRun` (a bound: the start is slower). */
  private walkUp(): number {
    const W = this.lock.RM.walk, c = this.cfg;
    return (W.delta(0, 1)[1] * this.lock.rate('walk') / W.dur) * (c.fadeIn + c.walkBeforeRun);
  }
  /** The lock's own least distance for a fast gait, in the authoring pipeline's metres (`ground.trotMinDist` / `runMinDist`). */
  private fastMin(r: Fast): number { return r === 'trot' ? this.table.ground.trotMinDist : this.table.ground.runMinDist; }

  /** The companion lands on its spot (`ground.land`): its tour reads a leash run let go on arrival as done (body.ts). */
  get lands(): boolean { return !!this.table.ground.land; }

  /** The gait clip the lock is carrying the body in (its walk, trot or run), or null: it stands or turns on the spot. */
  get gaitClip(): string | null {
    const L = this.lock;
    if (!L.active || L.st === 'idle' || L.st === 'turn') return null;
    return L.RM[L.to && L.u >= 0.5 ? L.to : L.g].name;
  }
  /** Ruling (b): the lock's own speed (the feet table's, actor units a second) and turn (its steer, capped by `maxCurvature`). */
  get motion(): { speed: number; turn: number } { return { speed: this.lock.speed, turn: this.lock.yawRate }; }

  /** body.js `walk`/`go`: standing quiet in the base, the lock takes the goal. False: not now (the clips wait). */
  take(g: Goal): boolean {
    const b = this.body, ground = this.base;
    // A companion that lands takes it while the stand is still fading in (an idle-mix clip cut by the ask, idleCut): the
    // lock turns or walks at once on the stand coming in, not 0.3 s later once the fade is done (no-slide round 1).
    const fading = !!b.animator.fade && !(this.table.ground.land && b.animator.fade.next === b.animator.action);
    if (this.lock.active || b.clipName !== ground || b.director.queue.length || fading || b.director.react || b.settle || this.turner.busy) return false;
    // Card C2b, bounce round 1, step 1: a goal with a stance is walked to the stance's own point, its `stop` (the clip
    // cards' arrival room) left out, and never past it (the brake's stop choice): the legs, not the settle, cover the way.
    const st = g.stance?.(), gx = st ? st.x : val(g.x), gz = st ? st.z : val(g.z), stop = st ? 0 : val(g.stop);
    const a = b.actor, k = this.node.scale.y, dist = Math.hypot(gx - a.x, gz - a.z), far = dist / k, r = this.role(g, dist), G = this.table.ground;
    if (!r) return false;
    const fast = r !== 'walk' && far >= this.fastMin(r) ? r : null;
    if (fast) { this.lock.RM.run = this.tables[fast]!; Object.assign(this.align, this.alignOf[fast]); this.cfg.runMinDist = this.fastMin(fast); }
    this.lock.take(); this.cfg.turnInPlaceDeg = this.TIP; this.T3.into = true; this.n.taken++;
    this.task = { g, t: 0, most: far / G.slowest + G.giveUp, cut: false, done: false, settle: 0 };
    this.lock.moveTo({ x: gx, z: gz, gait: fast ? 'run' : 'walk', stop: Math.max(G.stop, stop / k), ...(g.brake || st ? { brake: true } : {}), then: () => { if (this.task) this.task.done = true; } });
    return true;
  }

  /** Let go: the body's clips have it again, the feet are let go. */
  release(): void {
    if (!this.lock.active) return;
    this.lock.release(); this.task = null;
    Object.assign(this.T3, { into: false, carry: false, fix: false, pre: 0, w: 0, rem: 0, gest: null, phase: null });
    this.turner.hold.restore(); this.turner.hold.clear();
    const a = this.body.actor; a.speed = 0; a.turn = 0;
  }

  /** One frame, before the mixer: the goal's task and the lock. */
  step(dt: number): void {
    const T = this.task, b = this.body, ground = this.base;
    if (!this.lock.active || !T || !dt) return;
    if (b.director.react || b.clipName !== ground || b.director.queue.length || b.goal?.clips) { this.release(); return; } // an alert, a clip asked or a take-off walk (ruling c): it lets go at once
    const L = this.lock, g = T.g;
    if (!T.done) {
      if (!T.cut && b.goal !== g) { // the goal was taken away or changed: it stops on the gait's own next stop moment
        T.cut = true; this.n.cut++;
        if (L.goal && L.st === 'move' && (L.g !== 'walk' || L.to)) { const a = this.cfg.runMinDist * CUT_AHEAD * this.node.scale.y; L.goal.x = L.x + Math.sin(L.yaw) * a; L.goal.z = L.z + Math.cos(L.yaw) * a; L.goal.then = () => { T.done = true; }; }
        else L.halt();
      }
      if ((T.t += dt) > T.most && !T.cut) { L.halt(); L.goal = null; this.n.stuck++; T.cut = true; }
      if (!T.cut && L.goal && (L.st === 'idle' || L.st === 'turn' || this.T3.carry)) { L.goal.x = val(g.x); L.goal.z = val(g.z); }
      this.update(dt);
      if (T.done || (!L.goal && L.st === 'idle')) T.done = true;
      return;
    }
    this.update(dt); // the feet settle home on the stand (the lock idle)
    // A companion that lands (`ground.land`) waits on the stand only until its feet are home, as the lock's turn does
    // before it walks on (strideLock `tidy`): the 0.5 s was most of a short arrival (v2Depth, no-slide round 1).
    const home = !!this.table.ground.land && T.settle > FEET_HOME_MIN_S && !!this.lock.feetHome?.();
    if ((T.settle += dt) < this.table.ground.settle && !home) return;
    const mine = b.goal === g && !T.cut;
    this.release();
    if (!mine) return;
    this.n.arrived++; g.arrived = true;
    const st = g.stance?.(), a = b.actor;
    const end = () => {
      if (b.goal !== g) return; // taken away while it settled (an alert's window closed, the tour went on): its `then` is not owed
      if (st) this.turner.face(() => st.yaw); // the stance's heading, stepped round on the spot
      b.goal = null;
      g.then?.();
    };
    // Card C2b, a forced difference: the stance's PLACE is settled on by the body's own settle (the clip cards' last
    // centimetres), its heading kept. Nakama's roam strip can be 0 m deep (stone, 1920x1080), and a stop short of home
    // and off its line left every one-shot "leaving" from there, skipped (the lively life lost its jumps, bows, stretches).
    // Step 2: the settle is walked on the feet. C1's foot hold keeps the paws planted and steps them home one by one, at a
    // pace that never leaves a paw more than half its reach behind before its turn to step; it ends with the feet home.
    const far = Math.hypot(st ? st.x - a.x : 0, st ? st.z - a.z : 0), F = this.turner.lockCfg, k = this.node.scale.y;
    const pace = (F.maxReachMm / 2000) / (this.turner.hold.legs.length * F.settle.seconds) * k; // actor units a second
    // A companion that lands: the first half reach is taken in one paw's step (no paw is left further behind than the pace
    // allows), only the rest at the pace; the 0.3 s floor was most of a short last step (v2Depth at the depth limit).
    const half = (F.maxReachMm / 2000) * k, seconds = this.table.ground.land ? F.settle.seconds + Math.max(0, far - half) / pace : Math.max(SETTLE_S, far / pace);
    const held = { seconds, until: () => this.turner.hold.home(F.settle.beyondMm) };
    if (st && far > PLACE_EPS_M && b.settleOn({ x: st.x, z: st.z, yaw: a.yaw }, end, held)) return;
    end();
  }

  // ── T3 (body.js `intoWalk`): the lock's own update and write, wrapped ──
  private update(dt: number): void { this.lock.update(dt); }

  private wrapLock(): void {
    const L = this.lock, T3 = this.T3, IW = this.IW, upd = L.update.bind(L), wr = L.write.bind(L), first = () => L.RM.walk.starts[0]?.phase ?? 0, startAt = () => T3.phase ?? first();
    const hold = this.turner.hold, P = this.cfg.stepTurn;
    const fitStart = () => {
      const R = L.RM.walk; let best: { sc: number; k: number; agree: number; mm: number } | null = null;
      for (let k = 0; k < R.N; k++) {
        let on = 0, agree = 0, d2 = 0;
        for (const H of hold.legs) {
          const i = H.index, w = R.on[i]![k]!, planted = H.held && !H.step; if (w) on++; if (w === planted) agree++;
          if (w && planted && H.atBody) { const p = R.P[i]![k]!; d2 += (p[0] - H.atBody.x) ** 2 + (p[2] - H.atBody.z) ** 2; }
        }
        if (on < 2) continue; const sc = -agree * (IW.startFit!.agreeWeighsM2 ?? 1) + d2;
        if (!best || sc < best.sc) best = { sc, k, agree, mm: Math.sqrt(d2 / Math.max(1, on)) * 1000 };
      }
      T3.fit = best ? { phase: +(best.k / R.N).toFixed(3), agree: best.agree, rms_mm: +best.mm.toFixed(1), first: first() } : null; return best ? best.k / R.N : first();
    };
    L.write = () => {
      wr();
      if (T3.pre > 0 && L.turn?.total !== undefined) {
        const k = 1 - T3.pre, b = this.body.animator.action;
        for (const a of this.layers.all.values()) a.setEffectiveWeight(a.getEffectiveWeight() * k);
        b?.setEffectiveWeight(b.getEffectiveWeight() * k);
        const a = this.layers.all.get(L.RM.walk.name)!, p = startAt(); a.setEffectiveWeight(T3.pre); a.time = (p - Math.floor(p)) * L.RM.walk.dur;
      }
      if (T3.gest) { const a = this.layers.all.get(T3.gest.name)!; a.setEffectiveWeight(T3.gest.w); a.time = T3.gest.time; }
    };
    L.update = (dt: number) => {
      if (!L.active || !dt) return upd(dt);
      T3.w = 0; if (T3.gest && (T3.gest.w *= Math.exp(-dt / IW.gestureFade)) < GESTURE_GONE) T3.gest = null;
      upd(dt);
      const t = L.turn;
      if (T3.into && t?.total !== undefined && L.goal) {
        const left = Math.abs(t.total) - t.done!, cut = IW.carryDeg * D2R, lin = IW.preLin * clamp(1 - (left - cut) / Math.max(1e-6, (IW.preDeg - IW.carryDeg) * D2R), 0, 1);
        T3.pre = sm(lin); T3.rem = Math.sign(t.total) * left; if (IW.startFit && T3.phase === null && (lin > 0 || left <= cut + 1e-6)) T3.phase = IW.startFit.phase ?? fitStart();
        if (left <= cut + 1e-6) {
          const R = L.RM[t.role], a = this.layers.all.get(R.name)!; T3.gest = { name: R.name, w: a.getEffectiveWeight(), time: a.time };
          L.turn = null; L.st = 'idle'; L.g = 'walk'; L.to = null; L.wg = sm(IW.preLin); L.phi = startAt(); T3.carry = true; T3.fix = true; T3.pre = 0;
        }
        L.write(); return;
      }
      T3.pre = 0; T3.rem = t?.total !== undefined ? Math.sign(t.total) * (Math.abs(t.total) - t.done!) : 0;
      if (T3.fix && L.st === 'start') { L.lin = Math.max(L.lin, IW.preLin); T3.fix = false; if (T3.phase !== null) { L.phi = T3.phase; T3.phase = null; L.write(); } } // the lock's own start would begin at its first start moment
      if (!T3.carry) return;
      const g = L.goal; if (!g || L.st === 'stop' || L.st === 'turn' || (L.st === 'idle' && !T3.fix)) { T3.carry = false; return; }
      const e = wrap(Math.atan2(g.x - L.x, g.z - L.z) - L.yaw), left = Math.abs(e); if (left < CARRY_DONE_RAD) { T3.carry = false; return; }
      const d = Math.sign(e) * Math.min(left, P.degPerSecond * D2R * clamp((left + EASE_PAD_RAD) / (P.easeDeg * D2R), EASE_FLOOR, 1) * dt), [px, pz] = L.pivot, k = this.node.scale.y;
      const s1 = Math.sin(L.yaw), c1 = Math.cos(L.yaw); L.yaw = wrap(L.yaw + d); const s2 = Math.sin(L.yaw), c2 = Math.cos(L.yaw);
      L.x += (px * c1 + pz * s1 - (px * c2 + pz * s2)) * k; L.z += (-px * s1 + pz * c1 - (-px * s2 + pz * c2)) * k; L.yawRate += d / dt; T3.w = d / dt; T3.rem = e - d; L.write();
    };
  }
}
