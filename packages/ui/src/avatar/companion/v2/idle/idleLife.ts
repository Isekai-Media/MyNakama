/**
 * Idle's life on the body (2026-12-06): the director's intents (director.ts) handed to the body's
 * tour one at a time, and layer 1 (layer.ts) under them. The authoring pipeline's body verbs, as Nakama's tour plays them:
 *   quiet   the posture's loop for its seconds (the authoring pipeline's `idle` with `quiet`: no idle clip mix; or `rest`)
 *   act     its clips in order, each reached by the package's roads and played to its end; it does not travel. Before
 *           the first, the lean is let go (`@life-settle`, up to 2.5 s), so the clip starts from the pose it was made on.
 *           An act line's `blink`: seconds into its first clip it blinks once, the face's own timer held off meanwhile.
 *           A clip not reached in 4 s is given up; one still playing after 30 s is let go (`forced`).
 *   face    (card C1) a quiet stand begins with `@life-face`: with a stepped turn (turn/stepTurn.ts) and a viewer, the
 *           body steps round on the spot to face it (the authoring pipeline's `idle` with `face: 'camera'`), and while it stands it
 *           steps round again once the viewer is more than `look.refaceDeg` off. A sit or a lie never turns (the head
 *           follows: the gaze). Without a stepped turn nothing turns, as before.
 * A body in the air range keeps its base-set tour (the authoring pipeline brings it down to the floor first; Nakama's air range never lands).
 */
import type { CompanionManifest } from '@nakama/contracts/companion';
import type { Body } from '../body.ts';
import type { FaceLayer } from '../face.ts';
import type { TourStep } from '../moods.ts';
import { buildRoads, route } from '../routes.ts';
import { IdleDirector, seededDice, type Attend, type LifeIntent } from './director.ts';
import { LifeLayer, type LifeCtx, type LifeKit } from './layer.ts';
import type { IdleAct, IdleTable } from './table.ts';

/** The tour's special step that lets the lean go before an act. */
export const LIFE_SETTLE = '@life-settle';
/** The tour's special step that turns a quiet stand to face the viewer first (card C1). */
export const LIFE_FACE = '@life-face';

/** The stepped turn as Idle's life uses it: `off` is how far a heading is off the nose (radians), `within` the turn's own tolerance. */
interface LifeSpot { readonly busy: boolean; face(yawOf: () => number): boolean; off(yawOf: () => number): number; readonly within: number; readonly refaceRad: number }
/** The longest the lean is waited on before an act, seconds; under this level of standing lean it is gone (the authoring pipeline's). */
const SETTLE_MAX_S = 2.5;
const SETTLE_LEVEL = 0.02;
/** A clip of an act not reached in this long is given up; one under way this long is let go (the authoring pipeline's). */
const ACT_ASK_GIVE_UP_S = 4;
const ACT_FORCE_S = 30;
/** While an act's own blink is due, the face's timer waits at least this long (the authoring pipeline's). */
const ACT_BLINK_HOLD_S = 0.4;

export class IdleLife {
  readonly director: IdleDirector;
  readonly layer: LifeLayer;
  /** Idle's life runs (Idle energy, not the air range). */
  active = false;
  /** What the body was handed last. */
  intent: LifeIntent | null = null;
  /** Clips of acts let go after ACT_FORCE_S, and clips given up unreached. */
  forced = 0;
  givenUp = 0;
  private settleT = 0;
  private stepI = -2;
  private stepT = 0;
  private blinkT = 0;
  /** The stepped turn and the viewer's bearing from the middle of the feet (card C1); either null: no face, no reface. */
  spot: LifeSpot | null = null;
  viewerYaw: (() => number) | null = null;
  /** Turns begun to face the viewer: at a quiet stand's start, and again past `refaceRad`. */
  readonly faces = { start: 0, again: 0 };
  private faceBegun = false;
  private faceT = 0;

  constructor(readonly table: IdleTable, man: CompanionManifest, private readonly body: Body, kit: LifeKit, seeded: boolean) {
    const roads = buildRoads(man), meta = new Map(man.clips.map((c) => [c.name, c]));
    // An act is offered only when the body has every clip of it and can reach the first from its posture's loop.
    const can = (a: IdleAct) => a.clips.every((n) => meta.has(n)) && (() => { const c = meta.get(a.clips[0]!)!; return route(roads, table.postures[a.hub], c.loop ? c.name : c.from!) !== null; })();
    this.director = new IdleDirector(table.idle, seeded ? seededDice(table.idle.seed) : Math.random, can);
    this.layer = new LifeLayer(kit, table.layer, seeded ? seededDice(table.layer.seed) : Math.random);
  }

  start(): void { this.active = true; this.intent = null; this.director.start(); }
  stop(): void { this.active = false; this.intent = null; }

  /** The next intent, as tour steps. */
  day(): TourStep[] {
    const it = this.intent = this.director.next();
    this.settleT = 0; this.blinkT = 0; this.faceBegun = false; this.faceT = 0;
    if (it.do === 'quiet') return it.posture === 'stand' && this.spot ? [[LIFE_FACE, 0], [this.table.postures.stand, it.seconds]] : [[this.table.postures[it.posture], it.seconds]];
    return [[LIFE_SETTLE, 0], ...it.clips.map((n): TourStep => [n, 0])];
  }

  /** The settle step goes on (true) while the lean is still let go. */
  settling(): boolean { return this.layer.L.stand > SETTLE_LEVEL && this.settleT < SETTLE_MAX_S; }

  /**
   * The face step goes on (true): the authoring pipeline's `faceOnLock`, already within its tolerance it is done; otherwise it waits to
   * stand in its loop (at most ACT_ASK_GIVE_UP_S), turns, and its last feet step home.
   */
  facing(): boolean {
    const S = this.spot, yaw = this.viewerYaw;
    if (!S || !yaw) return false;
    if (S.busy) return true;
    if (this.faceBegun) return false;
    if (S.off(yaw) <= S.within) return false;
    if (S.face(yaw)) { this.faceBegun = true; this.faces.start++; return true; }
    return this.faceT < ACT_ASK_GIVE_UP_S;
  }

  /** Speaking, spoken to, or neither: the director's clocks and its look. */
  attend(v: Attend): void { this.director.attend(v); this.layer.L.voice = v || null; }

  /** One frame, before the body steps: the clock, the act's watch and its blink. */
  frame(dt: number, face: FaceLayer | null): void {
    if (!this.active) return;
    this.director.step(dt);
    const b = this.body, tour = b.tour, it = this.intent;
    if (it?.do === 'quiet' && it.posture === 'stand' && tour.on) this.reface(dt);
    if (!it || it.do !== 'act' || !tour.on) return;
    this.settleT += dt;
    if (tour.i !== this.stepI) { this.stepI = tour.i; this.stepT = 0; } else this.stepT += dt;
    const st = b.steps[tour.i];
    if (!st || st[0] === LIFE_SETTLE) return;
    // the act's own blink, seconds into its first clip
    if (it.blink && face && st[0] === it.clips[0] && b.clipName === st[0]) {
      for (const at of it.blink) if (this.blinkT < at && this.blinkT + dt >= at) face.blinkNow();
      this.blinkT += dt;
      face.holdBlinks(ACT_BLINK_HOLD_S);
    }
    const unreached = !tour.asked && this.stepT > ACT_ASK_GIVE_UP_S, stuck = this.stepT > ACT_FORCE_S;
    if (unreached || stuck) {
      if (unreached) this.givenUp++; else this.forced++;
      b.setTour(this.day());
    }
  }

  /** A quiet stand: the face step's wait, and once it stands facing the viewer, a turn again past `refaceRad` (the authoring pipeline's `idle`). */
  private reface(dt: number): void {
    const S = this.spot, yaw = this.viewerYaw, b = this.body, st = b.steps[b.tour.i];
    if (!S || !yaw || !st) return;
    if (st[0] === LIFE_FACE) { this.faceT += dt; return; }
    if (S.busy || st[0] !== this.table.postures.stand || b.clipName !== st[0]) return;
    if (S.off(yaw) > S.refaceRad && S.face(yaw)) this.faces.again++;
  }

  /** Layer 1's inputs this frame. `on`: the life is the body's now (its tour, on the ground, nothing told). */
  ctx(on: boolean, viewer: LifeCtx['viewer'], stageLooks: boolean): LifeCtx {
    const it = this.intent, acting = it?.do === 'act';
    return {
      on: on && this.active, still: !acting && this.body.clipName === this.table.postures.stand,
      gaze: !acting && !stageLooks, look: it?.do === 'quiet' ? it.look : null, viewer,
    };
  }
}
