/**
 * The v2 body: the authoring pipeline's actor, director, alerts, tour, idle mix and goTo (`kit.js` lines 165–288), ported as
 * they stand. The page carries the body: travel and turn come from each clip's card. Any clip asked for is reached by
 * the manifest's own routes (routes.ts); a one-shot hands on to the loop its card names; an alert cuts in at once and
 * the body goes back to the loop it left. Nothing here names a creature: every name is the manifest's.
 * Not here: the face, look-at, sway and springs ride on top of the clip in their own layers (engine.ts); the ball and the course (the tour's `@ball` and
 * `@course` steps end at once without a hook, exactly as the authoring pipeline's kit does without its page).
 */
import * as THREE from 'three';
import type { CompanionManifest, ManifestClip } from '@nakama/contracts/companion';
import { Animator, type PlayOptions } from './animator.ts';
import { buildRoads, route, type Roads } from './routes.ts';
import { inRoam, roamX, type RoamBounds } from '../behaviour.ts';
import type { TourStep } from './moods.ts';
import { celebrationKind, reactionNames } from './celebrations.ts';

const D2R = Math.PI / 180;
/**
 * The leash's look-ahead samples the body's path this many times a second. Not a clip rate: a clip's per-frame `travel` and
 * `turn` lists are read at the clip's own `fps` (a 60 fps list has twice the values for the same seconds).
 */
const LOOKAHEAD_HZ = 30;

// The authoring pipeline's tuning (kit.js), named. Distances are in body scales: `S` = height / BODY_SCALE_M (a 0.68 m companion is 1).
/** The height the authoring pipeline's distances are written for, metres. */
const BODY_SCALE_M = 0.68;
/** How fast the body's speed and turn ease toward what the clip asks, seconds (time constant). */
const MOVE_SMOOTH_S = 0.18;
/** Above this root lift (body scales) the body counts as off the ground: an alert plays its air version. */
export const AIR_LIFT_S = 0.25;
/** Under this ground speed (body scales a second) an arrived body counts as standing still. */
const STILL_SPEED_S = 0.04;
/** An arrived body settles on to its stance when it is within this (body scales) of it; further, the stance is skipped. */
export const SETTLE_REACH_S = 0.4;
/** How long the settle on to an exact spot and heading takes, seconds. */
export const SETTLE_S = 0.3;
/** It counts as there when this many seconds of its speed would carry it to the stop distance. */
const ARRIVE_LOOKAHEAD_S = 0.24;
/** A goal this far off the nose (radians) from a stand is turned to on the spot first (about 31.5 degrees). */
const TURN_ON_SPOT_RAD = 0.55;
/** A turn clip plays at most this many times its own angle (the turn clips are scaled to the angle). */
const TURN_SCALE_MAX = 2.05;
/** At rest it faces the viewer: this close (radians, 15 degrees) counts as facing. */
export const FACE_WITHIN_RAD = 0.26;
/** The turns a rest's face takes at most (a turn clip lands near, not on, its angle), and the longest it waits for them, seconds. */
const FACE_TRIES = 2;
const FACE_GIVE_UP_S = 6;
/** Gaiting with the goal this far off the nose (radians, about 77 degrees) and close, it would circle it: it stops and turns on the spot. */
const CIRCLE_RAD = 1.35;
/** "Close" for that, body scales. */
const CIRCLE_REACH_S = 1.3;
/** Steering: the turn asked is the heading error times this, a second. */
const STEER_GAIN = 5;
/** A hover's turn on the spot toward its goal, in radians a second (a quarter turn a second, the authoring pipeline's hover turn). */
const AIR_SPIN_RAD_S = Math.PI / 2;
/** The hover flies once its nose is this close to its goal (radians): closer than the ground's turn, a flight has no turn on the spot. */
const AIR_AIM_RAD = 0.12;
/** The depth slack the leash gives a flight under air only, in the authoring pipeline's body scale. */
const AIR_DEPTH_SLACK_S = 0.15;
/** Steering: the most turn asked, radians a second. */
const STEER_MAX = 3;
/** The idle mix's first idle comes this long after the body first stands, seconds. */
const FIRST_IDLE_S = 1.5;
/** Seconds between two idles, [shortest, longest], when the manifest gives none. */
const IDLE_EVERY_S: [number, number] = [3, 7];
/**
 * The leash: a gait whose path this many
 * seconds ahead, at its speed now, leaves the roam region is cut short and walks home (the stop and the turn home travel
 * a little: this is their room).
 */
const LEASH_LOOKAHEAD_S = 0.5;
/** Home is the roam region's centre, reached this close (in the authoring pipeline's body scale). */
export const LEASH_HOME_STOP_S = 0.15;
/** A gait in a roam region runs along it toward its far end, this share of the way from the centre to that end (the stop's room is the rest: a run overshoots its spot by about a third of a metre). */
export const LEASH_RUN_SHARE = 0.5;
/** A one-shot that would leave from where it stands is tried from this many spots across the region (both ends included), facing along it either way. */
const START_PROBES = 16;
/** Halvings that find the share of its travel a move that has no room at full travel is played with (to 1/4096 of it). */
const FIT_STEPS = 12;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const perFrame = (t: number | number[] | undefined, f: number): number => {
  if (!Array.isArray(t)) return t ?? 0;
  const i = Math.min(t.length - 1, Math.max(0, f)), a = Math.floor(i), b = Math.min(t.length - 1, a + 1);
  return t[a]! + (t[b]! - t[a]!) * (i - a);
};

type Num = number | (() => number);
const val = (v: Num): number => (typeof v === 'function' ? v() : v);
/**
 * A step along the heading (sx, sz) is never carried past the point (x, z): it is cut to what is left before the point,
 * and a point already behind leaves the step as it is. The one clamp of an ordered goal's brake (card B5) and of an air
 * route's carry.
 */
function stepUpTo(from: { x: number; z: number }, sx: number, sz: number, x: number, z: number, step: number): number {
  const left = (x - from.x) * sx + (z - from.z) * sz;
  return left >= 0 ? Math.min(step, left) : step;
}

/** Where to go: a spot (or a moving one), the gait, how far short to stop, and an exact place and heading to settle on. */
export interface Goal {
  x: Num; z: Num;
  gait: string | ((dist: number) => string);
  stop: Num;
  stance?: () => { x: number; z: number; yaw: number } | null;
  then?: () => void;
  /** The loop it arrives into (the base when absent): a flier crossing the air arrives into its hover (air.ts). */
  rest?: string;
  arrived?: boolean;
  turning?: boolean;
  /**
   * Card B5: once it arrives it leaves its gait at once (the blend to its rest starts mid-stride), never waiting for the
   * gait's next footfall (`manualStep`): a run waiting a footfall carried up to a cycle past its goal (0.44 m on the v2
   * dragon: past a wall, into a no-go), and the arrival's lookahead already covers the blend's own carry. The ordered
   * places set it (stage v2Commands `fast`); the life's own goals do not, so its walk arrives as before.
   */
  brake?: boolean;
  /**
   * Card C2b, ruling (c): the clip cards carry it, never the stride lock. A take-off walk (stage v2Commands' `take-off`
   * leg) sets it: the authoring pipeline's lock only stops to a stand and hands no walk on to a flight.
   */
  clips?: boolean;
}
/** A settle walked on the feet (card C2b): C1's foot hold keeps the paws planted and steps them, `until` the feet are home. */
export interface SettleSteps { seconds: number; until: () => boolean }
interface Settle { x: number; z: number; yaw: number; left: number; then?: () => void; held?: SettleSteps }
/** `spin`: a turn on the spot in radians a second, given whatever the clip carries (the hover turning to its goal, card B1). */
interface Over { speed?: number; turn?: number; spin?: number }

/** One alert: the event, the clip it played, what it cut into, where the body went back to. */
interface AlertRecord {
  kind: string; queued: boolean; dropped?: boolean; name?: string; over?: string; back?: string; action?: THREE.AnimationAction;
  /**
   * Which alert this is, counted from the body's first, set as it ARRIVES (playing or waiting): the alert's own identity,
   * so a waiting one is known by it when its reaction begins, whatever started or ended in between (fix round 2, F5).
   */
  seq?: number;
}

/**
 * The stepped turn on the spot (turn/stepTurn.ts), when the companion has one: while `busy` the body
 * is the turn's (the director waits), `face` begins a turn to a heading (false: not begun), `step` runs it before the mixer.
 */
interface SpotTurn { readonly busy: boolean; face(yawOf: () => number): boolean; step(dt: number): void }

/**
 * Ground travel on the stride lock (gait/travel.ts), when the engine runs it: `can` says a goal is
 * one it walks, `take` hands it over (false: not now), and while `active` the body is the lock's (it writes the actor).
 * Card C2b: `gaitClip` is the gait it carries the body in (null: standing or turning on the spot), `motion` its speed
 * (actor units a second) and turn (radians a second), read by the leash (ruling b). `lands`: the companion lands on its
 * spot (gait table `ground.land`, the fox); its tour also reads a leash run let go on arrival as done (no-slide round 1).
 */
interface GroundTravelHook {
  readonly active: boolean; readonly gaitClip: string | null; readonly motion: { speed: number; turn: number }; readonly lands?: boolean;
  can(g: Goal): boolean; take(g: Goal): boolean; step(dt: number): void;
}

interface Actor { x: number; y: number; z: number; yaw: number; speed: number; turn: number; wantSpeed: number; wantTurn: number }

interface BodyOptions {
  /** The object the body moves (its position and yaw). */
  node: THREE.Object3D;
  /** The skeleton's root bone (its rise is the lift: an air alert is chosen above a quarter of the body height). */
  root: THREE.Object3D | null;
  random?: () => number;
  /** Runs a tour step starting with `@`; false when it is over. Absent: the step ends at once (the authoring pipeline's kit without its page). */
  tourHook?: (name: string, tour: Body['tour']) => boolean;
}

export class Body {
  readonly animator: Animator;
  readonly roads: Roads;
  /** The body scale the authoring pipeline's distances are written in (a 0.68 m companion is 1). */
  readonly S: number;
  readonly actor: Actor;
  readonly director = { queue: [] as string[], react: null as AlertRecord | null, waiting: [] as AlertRecord[], resume: null as { place: string; tour: boolean } | null, lastPhase: -1 };
  readonly tour = { on: false, i: -1, t: 0, over: {} as Over, asked: false, seen: false, fresh: false, special: null as string | null, homed: false, face: null as { t: number; tries: number; st: TourStep } | null };
  /**
   * The bearing to the viewer (the screen's camera) from where it stands, in the actor's yaw space; null: no viewer known.
   * Set by the engine each frame. A rest step of the tour turns to it first (`faceStep`).
   */
  viewer: (() => number) | null = null;
  readonly alive: { on: boolean; t: number; next: number; last: string | null; played: number };
  goal: Goal | null = null;
  /**
   * The point an air route (air.ts) has its body on or going straight to, outside its cross: the speed it still carries
   * eases out up to it, never past it. Set by the route each frame before the body
   * steps, and spent by that step, so a route dropped or replaced leaves none behind.
   */
  carryTo: { x: number; z: number } | null = null;
  settle: Settle | null = null;
  over: Over = {};
  /** A clip played faster for now (a gait in a hurry); its travel goes up with it. */
  rates: Record<string, number> | null = null;
  travelScale = 1;
  /** A told one-shot's whole move played smaller to stay inside (card B4, `fit`): its clips and the share of their travel. */
  shrink: { names: ReadonlySet<string>; k: number; name: string; rest: string; played: boolean } | null = null;
  /** The ground speed's factor: the drawn depth scale (depth.ts), so a bigger body strides further and its feet do not slide. */
  stride = 1;
  turnScale = 1;
  /** The stepped turn (card C1); null: the old turn (the turn clips, scaled to the angle). */
  spot: SpotTurn | null = null;
  /** Card C2: the stride lock's ground travel (null: the clip cards carry the body). */
  travel: GroundTravelHook | null = null;
  /**
   * The region the tour keeps to (the stage frame's walk bounds, frame.ts); null roams as the authoring pipeline's page lets it (that page
   * has a follow camera). With one, the tour goes home first, as the authoring pipeline's own tour does with a home (lab4.js 140-152).
   */
  roam: RoamBounds | null = null;
  /**
   * Air only (the Air range on a flier, set by the engine): the hover it rests in and the forward flight it travels on.
   * While set, a goal the life gives a lifted body (the leash's way home, a strip run on a flying gait) flies there and
   * arrives into the hover, never on its feet (2026-11-28). Null: goals arrive on the base.
   */
  airOnly: { hover: string; forward: string } | null = null;
  /**
   * Air only was just set: a landing playing now (a one-shot from a lifted clip to one on the ground) or still to come
   * is cut, and the body goes back into its hover. A landing begun under the old range finished on the floor before the
   * take-off (card B1). Nothing else is cut: on the ground, the life lifts it by its own roads.
   */
  stayAloft(): void {
    const A = this.airOnly;
    if (!A) return;
    const landing = (n: string): boolean => { const c = this.meta.get(n); return !!c && !c.loop && !!c.from && this.lifted(c.from) && !!c.to && !this.lifted(c.to); };
    const q = this.director.queue;
    if (q.some(landing)) this.director.queue = [];
    if (landing(this.clipName) && !this.director.react) { this.director.queue = []; this.playClip(A.hover); }
  }
  /** The leash's walk home under way: `retry` plays the same step after it (a one-shot that would have left), else the next. */
  private homing: { retry: boolean; arrived: boolean } | null = null;
  /** The goal a gait step runs to in a roam region (the leash's own: it is let go when the step ends). */
  private leashRun: Goal | null = null;
  private readonly rootRestY: number;
  private readonly random: () => number;
  /** Alerts played per event: the next one takes the next of its variations. */
  private readonly variation = new Map<string, number>();

  constructor(readonly man: CompanionManifest, readonly clips: ReadonlyMap<string, THREE.AnimationClip>, readonly meta: ReadonlyMap<string, ManifestClip>, mixer: THREE.AnimationMixer, private readonly opts: BodyOptions) {
    const T = man.transitions;
    this.animator = new Animator(mixer, meta, { sync: !!T.gaitsInStep, ease: !!T.easedFade, seam: !!T.seamCut });
    this.roads = buildRoads(man);
    this.S = man.scale.height / BODY_SCALE_M;
    this.random = opts.random ?? Math.random;
    this.steps = man.cycle.tour;
    this.rootRestY = opts.root?.position.y ?? 0;
    const n = opts.node;
    this.actor = { x: n.position.x, y: 0, z: n.position.z, yaw: n.rotation.y, speed: 0, turn: 0, wantSpeed: 0, wantTurn: 0 };
    this.alive = { on: !!man.cycle.idles?.length, t: 0, next: FIRST_IDLE_S, last: null, played: 0 };
  }

  private m(name: string | null): ManifestClip { return this.meta.get(name!)!; }
  get clipName(): string { return this.animator.clipName!; }
  liftNow(): number { return this.opts.root ? Math.max(0, this.opts.root.position.y - this.rootRestY) : 0; }
  fadeFor(name: string): number { const T = this.man.transitions; return T.fade[name] ?? (this.m(name).kind === 'event' ? this.man.alerts.entry.fade : T.fade.default); }

  playClip(name: string, extra: Partial<PlayOptions> = {}): void {
    const T = this.man.locomotion.turn;
    if (T && name !== T.left && name !== T.right) this.turnScale = 1; // a turn clip's scale (steer, a rest's face) ends with the turn
    this.animator.play(this.clips.get(name)!, { fade: this.animator.action ? this.fadeFor(name) : 0, loop: this.m(name).loop, rate: this.rates?.[name] ?? 1, ...extra });
  }

  /** The loop the body is in, or is on its way to. */
  placeNow(): string { const m = this.m(this.clipName); return m.loop ? m.name : m.to!; }
  /** The last few centimetres on to a spot and heading (the clip cards' arrival; the stride lock's too, card C2b): false out of reach. */
  settleOn(st: { x: number; z: number; yaw: number }, then: () => void, held?: SettleSteps): boolean {
    if (Math.hypot(st.x - this.actor.x, st.z - this.actor.z) >= SETTLE_REACH_S * this.S) return false;
    this.settle = { ...st, left: held ? held.seconds : SETTLE_S, then, ...(held ? { held } : {}) };
    return true;
  }
  /** The gait carrying it: the stride lock's while the lock has the body (card C2b), else the clip playing. */
  get gaitNow(): string { return (this.travel?.active && this.travel.gaitClip) || this.clipName; }
  /** Where it is: the lock's gait while the lock has the body, else `placeNow`. */
  placeOrGait(): string { return (this.travel?.active && this.travel.gaitClip) || this.placeNow(); }
  /**
   * Ruling (b), one interface: how the travel model that has the body moves it, actor units and radians a second. The
   * stride lock's own (its feet table's speed, its steer under `maxCurvature`), else the clip card's (`speed` x stride, `turn`).
   */
  motion(): { speed: number; turn: number } {
    const a = this.actor;
    return this.travel?.active ? this.travel.motion : { speed: a.speed * this.stride, turn: a.turn };
  }

  /** Asks for a clip: the road to it from where the body is, then the clip. False while reacting, or with no road. */
  ask(name: string): boolean {
    if (this.director.react) return false;
    const m = this.meta.get(name);
    if (!m) return false;
    const path = route(this.roads, this.placeNow(), m.loop ? name : m.from!);
    if (!path) return false;
    this.director.queue = m.loop ? path : [...path, name];
    return true;
  }

  private drive(over: Over = {}): void {
    const a = this.animator.action!, m = this.m(this.clipName), f = a.time * m.fps, actor = this.actor;
    const sh = this.shrink;
    if (sh && m.name === sh.name) sh.played = true;
    if (sh && m.loop && (!sh.names.has(m.name) || (sh.played && m.name === sh.rest))) this.shrink = null; // back at rest, or in another loop: the fitted move is over
    const k = this.shrink?.names.has(m.name) ? this.shrink.k : 1;
    if (Array.isArray(m.travel)) actor.speed = actor.wantSpeed = perFrame(m.travel, f) * this.travelScale * k;
    else actor.wantSpeed = (over.speed ?? (m.travel ?? 0) * k) * (this.rates?.[m.name] ?? 1);
    if (Array.isArray(m.turn)) actor.turn = actor.wantTurn = perFrame(m.turn, f) * D2R * (a.isRunning() ? 1 : 0) * this.turnScale;
    else actor.wantTurn = over.spin ?? (over.turn ?? (m.turn || 0) * D2R) * (m.travel ? 1 : m.turn ? 1 : 0);
    if (m.kind === 'posture') actor.wantSpeed = 0;
  }

  private moveActor(dt: number): void {
    const actor = this.actor, k = 1 - Math.exp(-dt / MOVE_SMOOTH_S);
    const c = this.carryTo;
    this.carryTo = null; // spent by this step, whatever moves it: the route sets it again on its next frame
    if (this.travel?.active) { this.opts.node.position.set(actor.x, actor.y, actor.z); this.opts.node.rotation.y = actor.yaw; return; } // the stride lock moved it: only its legs move it
    actor.speed += (actor.wantSpeed - actor.speed) * k;
    actor.turn += (actor.wantTurn - actor.turn) * k;
    actor.yaw += actor.turn * dt;
    const sx = Math.sin(actor.yaw), sz = Math.cos(actor.yaw);
    let step = actor.speed * this.stride * dt;
    // An ordered (braked) goal is never carried past its point along the heading. Under
    // the page's uneven frames (a 0.1 s hitch) a run told "the floor beside the facecam" stopped 0.055 to 0.07 m inside
    // the face cam's span, and every way from there was refused or never started.
    const g = this.goal;
    if (g?.brake && step > 0) step = stepUpTo(actor, sx, sz, val(g.x), val(g.z), step);
    else if (c && step > 0) step = stepUpTo(actor, sx, sz, c.x, c.z, step);
    actor.x += sx * step;
    actor.z += sz * step;
    const st = this.settle; // the last few centimetres on to an exact spot and heading, while the body is blending to a stand
    if (st) {
      const k2 = dt >= st.left ? 1 : dt / st.left;
      actor.x += (st.x - actor.x) * k2; actor.z += (st.z - actor.z) * k2; actor.yaw += wrap(st.yaw - actor.yaw) * k2;
      st.left -= dt;
      if (st.left <= 0 && (!st.held || st.held.until())) { this.settle = null; st.then?.(); } // a stepped settle ends with its feet home
    }
    this.opts.node.position.set(actor.x, actor.y, actor.z);
    this.opts.node.rotation.y = actor.yaw;
  }

  private manualStep(): void {
    const a = this.animator.action!, m = this.m(this.clipName), q = this.director.queue;
    if (!m.loop && !a.isRunning()) this.playClip(q.length ? q.shift()! : m.to!);
    else if (m.loop && q.length) {
      const b = this.animator.beats(a), nb = this.m(q[0]!).beats, wrapped = b && this.director.lastPhase >= 0 && b.phase < this.director.lastPhase;
      const braked = !!this.goal?.brake && !!this.goal.arrived; // an ordered stop leaves the gait at once (card B5, Goal.brake)
      if (!this.animator.options.sync || !b || nb || wrapped || braked) this.playClip(q.shift()!); // a gait is left on a footfall; gait to gait blends at once, in step
      this.director.lastPhase = b ? b.phase : -1;
    }
    this.drive(this.tour.on ? this.tour.over : this.over);
  }

  /** An alert: the companion's own reaction cuts in at once, or waits its turn (up to `alerts.queue`). Null: no reaction for that event. */
  alertNow(event: string): AlertRecord | null {
    const A = this.man.alerts, d = this.director, kind = celebrationKind(A.reactions, event); // an alias, or the default (celebrations.ts)
    if (!kind) return null;
    const rec: AlertRecord = { kind, queued: !!d.react, seq: ++this.alerts };
    if (d.react) { if (d.waiting.length < A.queue) d.waiting.push(rec); else rec.dropped = true; return rec; }
    d.resume = { place: this.placeNow(), tour: this.tour.on };
    this.react(rec);
    return rec;
  }

  private react(rec: AlertRecord): void {
    const A = this.man.alerts;
    rec.over = this.clipName;
    const air = A.air && this.liftNow() > AIR_LIFT_S * this.S ? reactionNames(A.air[rec.kind]) : [];
    const names = air.length ? air : reactionNames(A.reactions[rec.kind]); // off the ground, the air version
    const turn = this.variation.get(rec.kind) ?? 0; // the event's variations in turn, one alert to the next
    this.variation.set(rec.kind, turn + 1);
    rec.name = names[turn % names.length];
    this.playClip(rec.name!);
    rec.action = this.animator.action!;
    this.director.react = rec;
    this.director.queue = [];
  }
  /** Alerts taken so far, a dropped one included (each one's `seq`). */
  private alerts = 0;

  /**
   * The reaction under way ends now, as it does when its clip runs out: the next waiting alert's reaction starts, else
   * the body goes back where the alert found it (`alerts.return`). False with none. A move window cuts a reaction short
   * with it when its voice stops (fix round 1).
   */
  endReaction(): boolean {
    const d = this.director, r = d.react, A = this.man.alerts;
    if (!r) return false;
    if (d.waiting.length) { this.react(d.waiting.shift()!); r.back = d.react!.name; return true; }
    d.react = null;
    const back = A.return.resume.includes(d.resume!.place) ? d.resume!.place : this.m(r.name!).to!;
    this.playClip(back, { fade: A.return.fade });
    r.back = back;
    return true;
  }

  private directorStep(dt: number): void {
    const d = this.director, r = d.react;
    if (r) {
      if (!this.animator.action!.isRunning()) this.endReaction();
      else this.drive();
    }
    if (!d.react) {
      if (this.spot?.busy) { this.manualStep(); return; } // the stepped turn has the body: nothing else is asked of it meanwhile
      if (this.travel?.active) { if (this.tour.on && dt) this.tourStep(dt); this.manualStep(); return; } // the stride lock has it: the tour (and its leash) still reads it (C2b)
      if (this.tour.on && dt) this.tourStep(dt);
      else if (dt) { this.yieldIdle(); this.steer(); this.keepAloft(); this.idleStep(dt); }
      this.manualStep();
    }
  }

  /** The tour: a day in the companion's life (`cycle.tour`: [clip, seconds to stay or 0 for a one-shot, optional turn in degrees a second]). */
  private tourStep(dt: number): void {
    const steps = this.steps, tour = this.tour, q = this.director.queue;
    if (this.homing) { this.walkHome(); return; }
    if (tour.face) { this.faceStep(dt); return; } // a rest's turn to the viewer first: its seconds start once it faces
    let st = steps[tour.i];
    const special = !!st && st[0][0] === '@';
    // The leash: a gait about to cross the region's edge is cut short, walks home, and the tour goes on with its next step.
    if (st && !special && this.roam && this.m(this.gaitNow).kind === 'gait' && !this.insideAhead(this.leashLook())) { this.letRunGo(); this.goHome(false); return; }
    // Under the stride lock the goal is let go in the frame it arrives (travel.ts `end`): for a companion that lands, its
    // `arrived` still says the run is done (the fox's tour stalled on the OBS strip; the dragon's life is kept as it is).
    const running = !!this.leashRun && (this.goal === this.leashRun || (!!this.travel?.lands && !!this.leashRun.arrived));
    if (special || running) { this.steer(); tour.over = this.over; }
    const clip = this.gaitNow, there = !special && !!st && clip === st[0] && !q.length;
    const done = !!st && (special
      ? !this.opts.tourHook || this.opts.tourHook(st[0], tour) === false
      : running ? this.leashRun!.arrived || (there && tour.t >= st[1])
        : this.m(st[0]).loop ? there && tour.t >= st[1] : tour.asked && tour.seen && clip !== st[0] && !q.length);
    if (tour.i < 0 || done) {
      this.letRunGo();
      if (!this.nextStep()) return;
      st = steps[tour.i]!;
    }
    if (special) return; // the step this frame began on (as in the authoring pipeline: a step after a special one starts counting next frame)
    if (this.gaitNow === st![0]) { tour.seen = true; if (!this.director.queue.length) tour.t += dt; }
  }

  /** The tour's next step begins; true when it asked for a clip this frame (false: a special step, or the walk home). */
  private nextStep(): boolean {
    // The day has ended: a fresh one from `refill` (an energy draws a new day each lap, so no day repeats).
    if (this.refill && this.tour.i >= 0 && this.tour.i + 1 >= this.steps.length) {
      const next = this.refill();
      if (next?.length) { this.steps = next; this.tour.i = -1; }
    }
    const n = this.steps.length;
    for (let k = 0; k < n; k++) {
      this.tour.i = (this.tour.i + 1) % n;
      const r = this.beginStep();
      if (r !== 'skip') return r === 'clip';
    }
    return false;
  }

  /**
   * Begins the tour's step `tour.i` (the authoring pipeline's order). With a roam region, a one-shot that would end outside it walks
   * home first and is then played from there, once; one that would leave even from home is skipped.
   */
  private beginStep(): 'clip' | 'special' | 'home' | 'skip' {
    const tour = this.tour, st = this.steps[tour.i]!;
    tour.t = 0; tour.seen = false; tour.face = null;
    tour.special = st[0][0] === '@' ? st[0] : null; tour.fresh = true; tour.over = {};
    if (tour.special) { tour.asked = true; return 'special'; }
    if (this.roam && !this.m(st[0]).loop && !this.landsInside(st[0])) {
      if (!tour.homed) { tour.homed = true; this.goHome(true); return 'home'; }
      tour.homed = false;
      return 'skip';
    }
    if (this.restsOutside(st) && !tour.homed) { tour.homed = true; this.goHome(true); return 'home'; } // once: a home it cannot reach rests where it is
    tour.homed = false;
    if (this.roam && this.m(st[0]).kind === 'gait' && this.m(st[0]).loop) {
      // Under air only a run with less room than the leash looks ahead (the gait's reach in LEASH_LOOKAHEAD_S) is not
      // flown: the hover holds and the tour goes on. On a short strip (the face cam's no-go leaves 0.42 m at 960x540) the
      // forward flight lasted 0.2 s between two hovers on every such step, the flicker again (card B1 round 2).
      const g = this.runGoal();
      if (this.airOnly && this.lifted(st[0]) && Math.hypot(g.x - this.actor.x, g.z - this.actor.z) < this.leashReach(st[0])) return 'skip';
      this.runAlong(st[0]); tour.asked = true; return 'clip';
    }
    if (this.restFaces(st)) { tour.face = { t: 0, tries: 0, st }; tour.asked = true; return 'clip'; }
    tour.asked = this.ask(st[0]);
    tour.over = st[2] ? { turn: st[2] * D2R } : {};
    return 'clip';
  }

  /**
   * A rest step (a ground posture loop) begun outside the roam region: it walks home before it settles (the root-over-placement
   * card). The OBS spawn lies in front of the region's near edge, and a sleep there showed its wake below the frame's floor edge.
   */
  private restsOutside(st: TourStep): boolean {
    const m = this.meta.get(st[0]);
    return !!this.roam && !this.airOnly && !!m && m.loop && m.kind === 'posture' && !this.lifted(st[0]) && !inRoam(this.roam, this.actor.x, this.actor.z);
  }

  /** The body has stopped gliding (a gait's speed eases out over MOVE_SMOOTH_S after it ends): a turn on the spot may start. */
  private still(): boolean { return this.actor.speed < STILL_SPEED_S * this.S; }

  /**
   * A rest step (a ground posture loop held for seconds: stand, sit, lie, sleep) begun standing or from a ground gait,
   * with the viewer more than FACE_WITHIN_RAD off the nose: it turns to the screen first.
   * Sitting or lying it does not turn (the head follows, as Idle's life). Walks, turns, flips and reactions are not rests.
   */
  private restFaces(st: TourStep): boolean {
    const viewer = this.viewer, m = this.meta.get(st[0]);
    if (!viewer || this.airOnly || st[1] <= 0 || !m || !m.loop || m.kind !== 'posture' || this.lifted(st[0])) return false;
    const here = this.m(this.placeNow());
    if (here.name !== this.man.base && !(here.kind === 'gait' && !this.lifted(here.name))) return false;
    return Math.abs(wrap(viewer() - this.actor.yaw)) > FACE_WITHIN_RAD;
  }

  /**
   * The rest's turn to the viewer, then its clip: once it stands in its ground loop, the stepped turn on the spot when the
   * companion has one (card C1), else the turn clip scaled to the angle (as `steer` turns to a goal). Done within
   * FACE_WITHIN_RAD, after FACE_TRIES turns, or after FACE_GIVE_UP_S; then the step's own clip is asked.
   */
  private faceStep(dt: number): void {
    const f = this.tour.face!, st = f.st, ground = this.man.base, q = this.director.queue, TURN = this.man.locomotion.turn;
    if (this.steps[this.tour.i] !== st) { this.tour.face = null; return; } // the tour moved on under it (a hold, a new day): the face goes with its step
    f.t += dt;
    const viewer = this.viewer, err = viewer ? wrap(viewer() - this.actor.yaw) : 0;
    const ready = this.clipName === ground && !q.length && !this.spot?.busy && !this.travel?.active;
    const over = !viewer || f.t > FACE_GIVE_UP_S;
    if (!ready && !over) { if (this.placeNow() !== ground && this.m(this.clipName).loop && !q.includes(ground)) this.ask(ground); return; }
    if (over || Math.abs(err) <= FACE_WITHIN_RAD || f.tries >= FACE_TRIES) {
      this.tour.face = null; this.turnScale = 1;
      this.tour.asked = this.ask(st[0]);
      this.tour.over = st[2] ? { turn: st[2] * D2R } : {};
      return;
    }
    f.tries++;
    this.turnScale = 1;
    if (this.spot) { if (!this.spot.face(viewer!)) f.tries--; return; } // false: not ready yet (its own tolerance is inside ours); FACE_GIVE_UP_S bounds the wait
    if (!TURN) { f.tries = FACE_TRIES; return; } // no turn clips: it rests as it stands
    if (!this.still()) { f.tries--; return; } // a turn clip carries the yaw only: it starts once the body stands still
    this.turnScale = Math.min(TURN_SCALE_MAX, Math.abs(err) / (TURN.degrees * D2R));
    this.ask(err > 0 ? TURN.left : TURN.right);
  }

  /**
   * A gait step in a roam region (a strip as deep as the world's depth band: the authoring pipeline's arcs do not fit in it): the step's
   * gait runs along the strip toward its far end, through the body's own goTo (it turns on the spot first, steers, and
   * stops short), for the step's seconds or until it gets there.
   */
  private runAlong(gait: string): void {
    const { x, z } = this.runGoal();
    const g: Goal = { x, z, gait, stop: 0, ...this.airRest(gait) };
    this.leashRun = g;
    this.goal = g;
  }
  /** How far this gait carries the body in the leash's lookahead at its full speed, metres. */
  private leashReach(gait: string): number {
    const t = this.m(gait).travel ?? 0, v = Array.isArray(t) ? Math.max(0, ...t) : t;
    return Math.abs(v) * (this.rates?.[gait] ?? 1) * this.stride * LEASH_LOOKAHEAD_S;
  }
  /** Where a strip run goes from here: its share of the way from the strip's middle toward the far end. */
  private runGoal(): { x: number; z: number } {
    const b = this.roam!, z = (b.z[0] + b.z[1]) / 2, [x0, x1] = roamX(b, z), mid = (x0 + x1) / 2;
    const end = this.actor.x > mid ? x0 : x1; // the far end
    return { x: mid + (end - mid) * LEASH_RUN_SHARE, z };
  }
  /**
   * The tour's steps: the manifest's day (`cycle.tour`) until an energy gives it another (port S6a, moods.ts; the authoring pipeline's
   * page swaps `man.cycle.tour`, here the body keeps its own so the manifest stays as loaded).
   */
  steps: TourStep[];
  /** Where the next day comes from when this one ends (null: the day plays again from its first step). */
  refill: (() => TourStep[] | null) | null = null;
  /** A new day: it plays from its first step the next time the tour looks (on now: at once). */
  setTour(steps: TourStep[]): void {
    if (!steps.length) return;
    this.steps = steps;
    this.resetLeash();
    this.tour.i = -1; this.tour.over = {}; this.tour.face = null; this.director.queue = [];
    if (this.goal && this.tour.on) { this.goal = null; this.over = {}; }
  }
  /** One draw from the body's own random stream (a mood's picks: a seeded engine replays them). */
  rand(): number { return this.random(); }
  /** It is on its way to a goal (a goTo, the leash's walk home or run). */
  get going(): boolean { return this.goal !== null; }
  /** Would this one-shot, started here and now, end outside the roam region (false with no region, or for a loop)? */
  wouldLeave(name: string): boolean { return !!this.roam && !this.m(name).loop && !this.landsInside(name); }

  /** The life starts again from its first step (`hold(false)`): a walk home or a run under way is forgotten with the goal. */
  resetLeash(): void { this.homing = null; this.leashRun = null; this.tour.homed = false; }

  /** The leash's run is over (its step ended, or it was cut short): the goal is let go. */
  private letRunGo(): void {
    if (this.leashRun && this.goal === this.leashRun) { this.goal = null; this.over = {}; }
    this.leashRun = null;
  }

  /** The roam region's home: its centre at its middle depth. */
  private home(): { x: number; z: number } {
    const b = this.roam!, z = (b.z[0] + b.z[1]) / 2, [x0, x1] = roamX(b, z);
    return { x: (x0 + x1) / 2, z };
  }

  /** The leash's walk home, through the body's own goTo: it turns on the spot, walks, stops and settles facing the camera.
   *  Under air only it flies home and arrives into the hover, from the ground too: a walk home was the ground activity
   *  seen after air only was set (card B1, 2026-11-30). */
  private goHome(retry: boolean): void {
    const h = this.home(), air = this.airOnly;
    const gait = air ? air.forward : this.man.locomotion.walk?.clip ?? this.man.base;
    const homing = { retry, arrived: false };
    this.homing = homing;
    this.tour.over = {};
    // Both settle the last centimetres on to home: a hover left the stop short of it stayed outside a thin strip (the
    // stone stage at 1280x720 has no depth), and the leash then cut every run on its first frame (card B1).
    // A companion that lands walks home as the region is NOW (no-slide round 1): a depth step moves the region while it
    // walks, and landing on the home it set out for stood it 9 mm in front of the region (v2Depth at the limit).
    const at = () => (this.roam && this.travel?.lands ? this.home() : h);
    this.goal = { x: () => at().x, z: () => at().z, gait, stop: LEASH_HOME_STOP_S * this.S, ...(air ? { rest: air.hover } : {}), stance: () => ({ ...at(), yaw: this.actor.yaw }), then: () => { homing.arrived = true; } };
  }

  /** A lifted clip (its card's `lift`): the body is in the air while it plays. */
  private lifted(name: string): boolean { return !!this.meta.get(name)?.lift; }
  /** Air only and a lifted gait: the goal arrives into the hover (it never lands); else nothing (it arrives on the base). */
  private airRest(gait: string): { rest?: string } {
    return this.airOnly && this.lifted(gait) ? { rest: this.airOnly.hover } : {};
  }

  /** Each tour frame while it walks home; once there, the step it went home for (or the next). */
  private walkHome(): void {
    const h = this.homing!;
    this.steer();
    this.tour.over = this.over;
    if (!h.arrived) return;
    this.homing = null;
    if (h.retry && this.beginStep() !== 'skip') return;
    this.nextStep();
  }

  /**
   * How far ahead the leash looks, seconds. Under air only a strip run on a lifted gait looks no further than its own
   * goal, which is inside the strip: at flight speed the full look ran past the goal and off a short strip (the face
   * cam's no-go leaves the stone stage a 0.42 m strip at 960x540), so every run was cut and flown home, and the hover
   * and the forward flight swapped about once a second (card B1 round 2). Being outside still cuts it.
   */
  private leashLook(): number {
    const g = this.leashRun, a = this.actor, v = Math.abs(this.motion().speed);
    if (!this.airOnly || !this.lifted(this.clipName) || !g || this.goal !== g || v <= 0) return LEASH_LOOKAHEAD_S;
    return Math.min(LEASH_LOOKAHEAD_S, Math.hypot(val(g.x) - a.x, val(g.z) - a.z) / v);
  }

  /** Is the body inside the roam region now, and where its speed and turn take it this many seconds ahead? */
  private insideAhead(seconds: number): boolean {
    const a = this.actor, r = this.roam!;
    // A flight under air only gets the depth slack: it steers along the strip and cannot turn on the spot mid-gait, and a
    // stage strip can have no depth at all (the stone stage at 1280x720), where any heading off the axis left it (card B1).
    const slack = this.airOnly && this.lifted(this.clipName) ? AIR_DEPTH_SLACK_S * this.S : 0;
    const b: RoamBounds = slack ? { ...r, z: [r.z[0] - slack, r.z[1] + slack] } : r;
    if (!inRoam(b, a.x, a.z)) return false;
    const steps = Math.max(1, Math.ceil(seconds * LOOKAHEAD_HZ)), dt = seconds / steps;
    let { x, z, yaw } = a;
    const mo = this.motion(); // ruling (b): the speed and turn of whichever travel model has the body
    for (let i = 0; i < steps; i++) { yaw += mo.turn * dt; x += Math.sin(yaw) * mo.speed * dt; z += Math.cos(yaw) * mo.speed * dt; if (!inRoam(b, x, z)) return false; }
    return true;
  }

  /** Does this one-shot, started where the body is facing as it is, keep inside the roam region to its end (its own travel and turn)? */
  private landsInside(name: string): boolean { return this.landsFrom(name, this.actor, this.placeNow(), 1); }

  /** Where this one-shot's whole move comes to rest: the hover under air only for a lifted clip, else the base. */
  private restFor(name: string): string { return this.airOnly && this.lifted(name) ? this.airOnly.hover : this.man.base; }

  /**
   * The whole move one ask of a one-shot plays from the loop `place` (card B4): its road in, itself, and for a lifted
   * one-shot its road back down to rest (`comeDown`). A barrel roll runs from and to the forward flight: its take-off and
   * landing carried the dragon past the left edge at 1280x720 while the roll's own 40 frames stayed inside.
   */
  private chainOf(name: string, place: string): string[] {
    const m = this.m(name);
    return [...(route(this.roads, place, m.from!) ?? []), name, ...this.comeDown(name)];
  }

  /**
   * A lifted one-shot that hands over to a loop that is not where it rests (a roll's forward flight) comes back down to
   * rest after it, by the road from that loop (card B4, criterion 5): with the life held, the forward flight it was left
   * in flew on, out of the picture, with no order. Empty for any other clip.
   */
  private comeDown(name: string): string[] {
    const m = this.m(name), rest = this.restFor(name);
    return !m.loop && this.lifted(name) && m.to && m.to !== rest ? route(this.roads, m.to, rest) ?? [] : [];
  }

  /** Does the whole move of one-shot `name`, started at `from` in the loop `place`, its travel times `k`, stay inside the roam region? */
  private landsFrom(name: string, from: { x: number; z: number; yaw: number }, place: string, k: number): boolean {
    const b = this.roam!;
    let { x, z, yaw } = from;
    if (!inRoam(b, x, z)) return false;
    for (const n of this.chainOf(name, place)) {
      const m = this.meta.get(n), clip = this.clips.get(n);
      if (!m || !clip || (!m.travel && !m.turn)) continue;
      const dt = 1 / m.fps, frames = Math.max(1, Math.round(clip.duration * m.fps));
      for (let f = 0; f < frames; f++) {
        const speed = (Array.isArray(m.travel) ? perFrame(m.travel, f) : m.travel ?? 0) * this.stride * k;
        const turn = (Array.isArray(m.turn) ? perFrame(m.turn, f) : m.turn ?? 0) * D2R;
        yaw += turn * dt; x += Math.sin(yaw) * speed * dt; z += Math.cos(yaw) * speed * dt;
        if (!inRoam(b, x, z)) return false;
      }
    }
    return true;
  }

  /** The largest share of its travel (0..1) with which the whole move, from `from` in `place`, stays inside; -1 when even in place it does not. */
  private roomFrom(name: string, from: { x: number; z: number; yaw: number }, place: string): number {
    if (this.landsFrom(name, from, place, 1)) return 1;
    if (!this.landsFrom(name, from, place, 0)) return -1;
    let lo = 0, hi = 1;
    for (let i = 0; i < FIT_STEPS; i++) { const k = (lo + hi) / 2; if (this.landsFrom(name, from, place, k)) lo = k; else hi = k; }
    return lo;
  }

  /**
   * Where to stand, and which way to face, so that one-shot `name`, played from there at rest, lands inside the roam
   * region (card B4): where it stands now when its whole move fits from there, else the nearest of `START_PROBES` spots
   * across the region, facing along it either way, where it fits; with no such spot, the spot and heading with the most
   * room (the move is then played smaller, `fit`). Null with no region, or for a loop.
   */
  startInside(name: string): { x: number; z: number; yaw: number } | null {
    const m = this.meta.get(name), b = this.roam;
    if (!m || m.loop || !b) return null;
    const a = this.actor, rest = this.restFor(name);
    if (this.landsFrom(name, a, rest, 1)) return { x: a.x, z: a.z, yaw: a.yaw };
    const z = clamp(a.z, b.z[0], b.z[1]), [x0, x1] = roamX(b, z);
    let best = { x: (x0 + x1) / 2, z, yaw: a.yaw }, room = -1;
    for (let i = 0; i < START_PROBES; i++) {
      const x = START_PROBES > 1 ? x0 + ((x1 - x0) * i) / (START_PROBES - 1) : (x0 + x1) / 2;
      for (const yaw of [Math.PI / 2, -Math.PI / 2]) {
        const r = this.roomFrom(name, { x, z, yaw }, rest);
        if (r > room + 1e-6 || (r >= 1 && room >= 1 && Math.abs(x - a.x) < Math.abs(best.x - a.x))) { best = { x, z, yaw }; room = r; }
      }
    }
    return best;
  }

  /**
   * A told one-shot was just asked (card B4): a lifted one comes back down to rest after it (`comeDown`, queued here), and
   * its whole move plays at the largest share of its travel that
   * keeps it inside the roam region (all of it when it fits; in place when nothing else does). The share applies to the
   * clips of that move only and ends when the body comes to rest in another loop.
   */
  fit(name: string): number {
    const m = this.meta.get(name);
    this.shrink = null;
    if (!m || m.loop) return 1;
    const down = this.comeDown(name);
    if (down.length && this.director.queue.at(-1) === name) this.director.queue.push(...down); // the move ends at rest
    if (!this.roam) return 1;
    const k = Math.max(0, this.roomFrom(name, this.actor, this.placeNow()));
    if (k < 1) this.shrink = { names: new Set([this.placeNow(), ...this.chainOf(name, this.placeNow())]), k, name, rest: this.restFor(name), played: false };
    return k;
  }

  /**
   * The idle mix (`cycle.idles`): while the body stands in its idle loop with nothing asked of it, one idle clip plays
   * every `cycle.idleEvery` seconds, never the same twice running.
   */
  private idleStep(dt: number): void {
    const I = this.man.cycle.idles, alive = this.alive, idle = this.man.cycle.idle || this.man.base;
    if (!alive.on || !I?.length || this.goal || this.settle || this.director.queue.length || this.clipName !== idle) { alive.t = 0; return; }
    if ((alive.t += dt) < alive.next) return;
    const [a, b] = this.man.cycle.idleEvery ?? IDLE_EVERY_S;
    alive.t = 0; alive.next = a + this.random() * (b - a);
    let n: string;
    do n = I[Math.floor(this.random() * I.length)]!; while (I.length > 1 && n === alive.last);
    if (this.meta.has(n) && this.ask(n)) { alive.last = n; alive.played++; this.idlePick = n; }
  }

  /**
   * Air only while the life is held (a told move holds until told): a body standing still on the ground with nothing
   * asked of it lifts into the hover and holds there. A held dragon stood on the floor under air only for as long as the
   * hold lasted (card B1). Only the idle stand is lifted: a told loop (a sit, a sleep) is left as it was told.
   */
  private keepAloft(): void {
    const A = this.airOnly, ground = this.man.base;
    if (!A || this.goal || this.settle || this.director.queue.length || this.clipName !== ground || this.placeNow() !== ground) return;
    this.idlePick = null;
    this.ask(A.hover);
  }

  /** The idle-mix clip asked last, while it is ahead or playing (null once the body is back on its idle loop). */
  private idlePick: string | null = null;

  /**
   * The idle mix plays only with nothing asked of the body, so it yields: while the life is held, a clip asked by name, a
   * told walk (a goal) or a thinking clip cuts the idle-mix clip playing now at once, never waiting out its length (the
   * Fox's idle_doze_nod is 5.5 s). The tour's own steps never come here: they wait for it, as the authoring pipeline's do.
   */
  private yieldIdle(): void {
    const p = this.idlePick, q = this.director.queue;
    if (!p) return;
    if (this.clipName !== p) { if (this.clipName === (this.man.cycle.idle || this.man.base) && !q.length) this.idlePick = null; return; }
    if (!this.goal && !q.length) return;
    this.idlePick = null;
    this.playClip(q.length ? q.shift()! : this.placeNow());
  }

  /**
   * Going to a spot: turns on the spot first when it is well off the nose (the turn clips, scaled to the angle), walks
   * or runs there steering by the gait's turn, stops `stop` short, and settles the last centimetres on to `stance()`.
   */
  private steer(): void {
    const g = this.goal, actor = this.actor, ground = this.man.base, TURN = this.man.locomotion.turn;
    const base = g?.rest ?? ground;
    if (!g) { this.over = {}; return; }
    const dx = val(g.x) - actor.x, dz = val(g.z) - actor.z, dist = Math.hypot(dx, dz), err = wrap(Math.atan2(dx, dz) - actor.yaw);
    const gaiting = this.m(this.clipName).kind === 'gait', stop = val(g.stop), q = this.director.queue;
    this.over = {};
    if (this.travel && !g.arrived && !g.turning && this.travel.can(g)) { // card C2: the stride lock walks it, from a quiet stand
      if (!this.travel.take(g) && this.placeNow() !== ground && !q.includes(ground)) this.ask(ground);
      return;
    }
    if (g.arrived) {
      if (this.clipName === base && !q.length && actor.speed < STILL_SPEED_S * this.S && !this.settle) {
        const done = () => { if (this.goal === g) this.goal = null; g.then?.(); };
        const st = g.stance?.();
        if (!st || !this.settleOn(st, done)) done();
      }
      return;
    }
    if (dist <= stop + actor.speed * this.stride * ARRIVE_LOOKAHEAD_S || !this.man.locomotion.walk) { g.arrived = true; if (this.placeNow() !== base) this.ask(base); return; }
    if (g.turning) { if (this.clipName === ground && !q.length) { g.turning = false; this.turnScale = 1; } return; }
    // A goal that rests in the air turns on the spot in its rest (the hover) before it flies: the ground's turn clips
    // are the ground's. Without it a hover facing away from its goal started the gait, the leash cut it in a frame and
    // the hover and the gait swapped every frame (air only: it glitched from the ground to the air).
    if (base !== ground && !gaiting && Math.abs(err) > AIR_AIM_RAD) {
      if (this.placeNow() !== base && !q.includes(base)) this.ask(base);
      else if (this.clipName === base && !q.length) this.over = { spin: clamp(err * STEER_GAIN, -AIR_SPIN_RAD_S, AIR_SPIN_RAD_S) };
      return;
    }
    if (!gaiting && this.placeNow() === ground && Math.abs(err) > TURN_ON_SPOT_RAD && this.spot) { // the stepped turn on the spot (card C1): its feet step round under it
      if (this.clipName === ground && !q.length) { const gx = val(g.x), gz = val(g.z); this.spot.face(() => Math.atan2(gx - actor.x, gz - actor.z)); }
      return;
    }
    // Turn on the spot first (on the ground only). A turn clip carries the yaw only: it starts once the glide has ended.
    if (!gaiting && this.placeNow() === ground && Math.abs(err) > TURN_ON_SPOT_RAD && TURN) {
      if (this.clipName === ground && this.still()) { this.turnScale = Math.min(TURN_SCALE_MAX, Math.abs(err) / (TURN.degrees * D2R)); this.ask(err > 0 ? TURN.left : TURN.right); g.turning = true; }
      return;
    }
    if (gaiting && Math.abs(err) > CIRCLE_RAD && dist < CIRCLE_REACH_S * this.S) { this.ask(base); return; } // it would circle the spot: stop, and turn on the spot
    const gait = typeof g.gait === 'function' ? g.gait(dist) : g.gait;
    if (this.placeNow() !== gait && !q.includes(gait)) this.ask(gait);
    this.over = { turn: clamp(err * STEER_GAIN, -STEER_MAX, STEER_MAX) };
  }

  /** One frame, in the authoring pipeline's order: the director, the mixer, then the body carried. */
  step(dt: number): void {
    this.directorStep(dt);
    this.spot?.step(dt);
    this.travel?.step(dt);
    this.animator.advance(dt);
    this.moveActor(dt);
  }
}
