/**
 * A push: the companion plays with its ball with the clips it has (the V1 cap: no new clips). It
 * walks toward the ball from where it is and stops just behind it (its nose a ball's radius off the far side), so it
 * faces through the ball as the walk ends; after a short stop it noses it on in that direction (the nudge: an impulse
 * over the ball's mass); then it looks around. The ball rolls by its own physics (physics/ball.ts).
 */
import type { CompanionActor } from '../../companion/actor.ts';
import { BallBody, nudgeSpeed } from '../../physics/ball.ts';

interface BallPlaySpec {
  /** The nudge: the companion's impulse on the ball, N s (0.036 rolls the meadow ball at 0.6 m/s). */
  impulseNs: number;
  /** A clip to play after the nudge (watching it roll); absent or not held: none. */
  lookAfter?: string;
}

/** The short stop between the walk's end and the nudge, seconds. */
const NUDGE_PAUSE_S = 0.3;

export class BallPlay {
  private phase: 'walk' | 'stop' | 'done' = 'walk';
  private t = 0;
  private walked = false;
  private dir = { x: 1, z: 0 };
  private lifeWas = true;

  constructor(private readonly actor: CompanionActor, private readonly ball: BallBody, private readonly mpu: number, private readonly spec: BallPlaySpec) {}

  get done(): boolean { return this.phase === 'done'; }

  /** Walk toward the ball and stop behind it; false when it cannot walk. */
  start(): boolean {
    const a = this.actor, b = this.ball, here = a.swept();
    if (!here || a.walkUnavailable && !/stage/.test(a.walkUnavailable)) return false;
    const bx = b.pos.x / this.mpu, bz = b.pos.z / this.mpu;
    const side = bx - here.x >= 0 ? 1 : -1; // it comes from its own side and noses the ball on, away from itself
    this.dir = { x: side, z: 0 };
    const reach = (a.metrics()?.length ?? 0) / 2 + b.physics.radiusM / this.mpu;
    this.lifeWas = a.lifeOn;
    a.setLife(false);
    a.direct({ kind: 'walkTo', x: bx - side * reach, z: bz });
    return true;
  }

  update(dt: number): void {
    const a = this.actor;
    this.t += dt;
    if (this.phase === 'walk') {
      if (a.state.mode === 'walk') this.walked = true;
      else if (this.walked) { this.phase = 'stop'; this.t = 0; } // the walk ended, facing through the ball
      else if (a.idle && this.t > 0.5) this.end(); // nothing pending and no walk: the machine dropped it (a directive waits for a seam, so time is no test)
      return;
    }
    if (this.phase === 'stop' && this.t >= NUDGE_PAUSE_S) {
      this.ball.nudge(this.dir, nudgeSpeed(this.spec.impulseNs, this.ball.physics));
      if (this.spec.lookAfter && a.clipDurations.has(this.spec.lookAfter)) a.direct({ kind: 'clip', clip: this.spec.lookAfter });
      this.end();
    }
  }

  private end(): void {
    this.phase = 'done';
    this.actor.setLife(this.lifeWas);
  }
}
