/**
 * The conductor: runs the director on its slow tick and applies its actions to the companion (the stage host's adapter
 * implements the target). A spot visit holds the actions after it until the companion arrives (the navigator's `goTo`);
 * a dawn visit faces the morning light on arrival. Never per frame: between ticks it only checks for an arrival.
 */
import type { Directive } from '../companion/machine.ts';
import type { Action, Director } from './director.ts';
import type { SpotKind } from './directorSpec.ts';

/** What the conductor drives: the companion through the stage (StageHost), or the bare state machine in a test. */
export interface DirectorTarget {
  readonly idle: boolean;
  readonly navigating: boolean;
  readonly posture: string;
  /** The spot kinds the world offers (none on a bare overlay or the desktop). */
  readonly spots: SpotKind[];
  /** The postures that need a place it could take where it stands. */
  readonly ledges: string[];
  setLife(on: boolean): void;
  direct(d: Directive): void;
  /**
   * Go to the world's spot of this kind (the navigator), the one facing nearest `facing` when given. Returns the spot's
   * own heading to face on arrival, or null when there is none or no route.
   */
  goToSpot(kind: SpotKind, facing?: number, settle?: string): { facing?: number } | null;
  /** Settle where it stands into a posture that needs a place; false when it cannot. */
  place(posture: string): boolean;
  /** A ball at rest within reach. */
  readonly ball?: boolean;
  /** Play with the ball (a push); false when it cannot. */
  playBall?(): boolean;
  /**
   * Pivot to a heading, eased and head-led (the actor's `turnTo`); false when it cannot start one now (not on its base
   * loop: a walk's stop still fading, a rest).
   */
  turnTo(heading: number): boolean;
  /**
   * While a directive waits for the base loop's seam: wall seconds until it is taken (the moment it visibly moves);
   * null when none waits. Absent: unknown (C4 counts to the director's own schedule).
   */
  readonly secondsToSeam?: number | null;
  /** Keep the life from drifting into a posture by its own draw (null: no longer). */
  avoid(posture: string | null): void;
  /** A script's step holds this posture for `seconds` with the life on (null: the hold ends). Absent: nothing to hold. */
  hold?(posture: string | null, seconds: number): void;
}

/**
 * An arrival's turn that cannot start yet (the walk's stop still fading) is retried this long, then dropped: a late
 * facing is never worth an instant snap.
 */
export const ARRIVAL_TURN_WAIT_S = 3;

export class Conductor {
  private acc = 0;
  private queue: Action[] = [];
  private faceOnArrival: number | null = null;
  /** An arrival's turn waiting for the base loop: its heading and how long it has waited (null: none). */
  private arrivalTurn: { heading: number; waited: number } | null = null;
  private wasNavigating = false;
  /** The last update's clock (ms; null: never updated). */
  private lastNow: number | null = null;

  constructor(private readonly director: Director, private readonly target: DirectorTarget, private readonly tickSeconds = 2) {}

  get mood(): Director['mood'] { return this.director.mood; }
  get phase(): Director['phase'] { return this.director.phase; }
  input(nowMs: number): void { this.director.input(nowMs); }
  script(raw: unknown, nowMs: number): string[] { return this.director.script(raw, nowMs); }
  world(style: string): void { this.director.world(style); }
  foreground(kind: string | null): void { this.director.foreground(kind); }

  /**
   * Contract C4 on the conductor's clock: milliseconds from its last update to the tick that will act on the director's
   * next scheduled transition (the first tick at or after it is due); null when nothing is scheduled.
   */
  msUntilNextBehaviour(): number | null {
    // A directive waiting for the base loop's seam moves there, not at the tick that posted it.
    const seam = this.target.secondsToSeam;
    if (typeof seam === 'number' && Number.isFinite(seam)) return Math.max(0, seam * 1000);
    return this.tickFor(this.director.nextDueMs());
  }

  /** The same for the playing script's next step only (null: none): the life plans no leg that would overrun it. */
  msUntilNextStep(): number | null { return this.tickFor(this.director.nextStepDueMs()); }

  /** Milliseconds from the last update to the first tick at or after `due`. */
  private tickFor(due: number | null): number | null {
    if (due === null || this.lastNow === null) return null;
    const tick = this.tickSeconds * 1000, next = this.lastNow + (this.tickSeconds - this.acc) * 1000;
    return Math.max(0, (due <= next ? next : next + Math.ceil((due - next) / tick - 1e-9) * tick) - this.lastNow);
  }

  update(dt: number, nowMs: number, hour: number): void {
    const t = this.target;
    if (this.wasNavigating && !t.navigating && this.faceOnArrival !== null) { this.arrivalTurn = { heading: this.faceOnArrival, waited: 0 }; this.faceOnArrival = null; }
    this.wasNavigating = t.navigating;
    this.turnOnArrival(dt);
    this.lastNow = nowMs;
    this.acc += dt;
    if (this.acc >= this.tickSeconds) {
      this.acc %= this.tickSeconds;
      this.queue.push(...this.director.tick(nowMs, hour, { idle: t.idle, posture: t.posture, navigating: t.navigating, spots: t.spots, ledges: t.ledges, ball: !!t.ball }));
    }
    while (this.queue.length && !t.navigating) {
      const a = this.queue.shift()!;
      this.apply(a);
      if (a.kind === 'spot' && t.navigating) break; // the rest waits for the arrival
    }
  }

  /** Arrived: the eased pivot to the spot's heading, once it can start (a new trip, or the wait running out, drops it). */
  private turnOnArrival(dt: number): void {
    const turn = this.arrivalTurn;
    if (!turn) return;
    if (this.target.navigating || turn.waited > ARRIVAL_TURN_WAIT_S || this.target.turnTo(turn.heading)) { this.arrivalTurn = null; return; }
    turn.waited += dt;
  }

  private apply(a: Action): void {
    const t = this.target;
    switch (a.kind) {
      case 'life': t.setLife(a.on); break;
      case 'posture': t.direct({ kind: 'posture', to: a.to }); break;
      case 'clip': t.direct({ kind: 'clip', clip: a.clip }); break;
      case 'walk': t.direct({ kind: 'walk' }); break;
      case 'spot': {
        const went = t.goToSpot(a.spot, a.facing, a.settle);
        if (went) { this.faceOnArrival = a.facing ?? went.facing ?? null; this.arrivalTurn = null; }
        break;
      }
      case 'avoid': t.avoid(a.posture); break;
      case 'hold': t.hold?.(a.posture, a.seconds); break;
      case 'ball': t.playBall?.(); break;
      case 'place': if (!t.place(a.posture) && a.fallback) t.direct({ kind: 'posture', to: a.fallback }); break;
    }
  }
}
