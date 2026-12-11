/**
 * A ground body's way up on to a top and down off it: "jump onto it" goes to the top of that source, never a jump
 * in place. The flier's way is the air
 * (air.ts); a body that does not fly has its package's jump (`locomotion.jump`: the clip, and the height the clip itself
 * lifts). The clip plays as it always does, where the body stands; what this adds is the one thing the clip cannot know:
 * the body is carried, while the clip plays, from where it took off to where it touches down, the height under it going
 * from one surface to the other. Going up, it rises first and then crosses over the top; coming down, it crosses off
 * the edge first and then drops, so it never passes through the thing it jumps on to.
 *
 * Phase by phase, each waiting for the one before: `approach` (walk, at the height it stands at, to where it takes off),
 * `face` (turn toward where it lands), `jump` (the clip, carried), `land` (its base loop), `walk` (on to the point it
 * was sent to, when it touched down short of it), `settle` (the posture it was sent to rest in). The plan is the air
 * route's own (AirPlan), so the stage drives both the same way; a leap never holds in the air.
 */
import type { AirPlan } from './air.ts';
import type { Body } from './body.ts';

/** How high a body jumps on to a top, in its jump clip's own heights (the clip lifts it; the leap carries the rest). */
export const LEAP_REACH_JUMPS = 4;
/** The share of the jump clip by which the leading axis is done (the height going up, the crossing coming down). */
const LEAP_LEAD = 0.6;
/** Turning toward the landing before the jump, radians a second. */
const LEAP_TURN_RAD_S = 3;
/** Within this (metres) of a point it is there; within this (radians) of a heading it faces it. */
const NEAR_M = 2e-3, NEAR_RAD = 0.03;
/** A phase not done in this long ends the route (seconds): a road the body cannot take never holds it. */
const LEAP_PHASE_MAX_S = 20;
type LeapPhase = 'approach' | 'face' | 'jump' | 'land' | 'walk' | 'settle';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Fast at first, slow at the end, and the other way round (0..1 to 0..1). */
const easeOut = (u: number) => Math.sin((u * Math.PI) / 2);
const easeIn = (u: number) => 1 - Math.cos((u * Math.PI) / 2);

/** Where it takes off and touches down: x on the surface it stands on, and x on the one it lands on. */
export interface LeapWay { from: number; to: number }

export class LeapRoute {
  phase: LeapPhase = 'approach';
  /** A leap never holds in the air (the stage's hold is a flier's). */
  readonly holding = false;
  private t = 0;
  private asked = false;
  /** The jump under way: where it left from (x, z, y), once the clip is playing. */
  private from: { x: number; z: number; y: number } | null = null;

  constructor(readonly plan: AirPlan, private readonly body: Body, private readonly jump: string, private readonly walk: string, private readonly way: LeapWay) {}

  /** One frame, before the body steps. False once the route is over (done or given up). */
  step(dt: number): boolean {
    const b = this.body, a = b.actor, p = this.plan;
    if ((this.t += dt) > LEAP_PHASE_MAX_S) return this.end(false);
    if (b.director.react) { if (this.phase === 'jump' && this.from) this.touchDown(); return true; } // an alert: it is put down where it was going, the alert plays there
    switch (this.phase) {
      case 'approach':
        if (Math.abs(a.x - this.way.from) <= NEAR_M && Math.abs(a.z - p.z) <= NEAR_M) { this.next('face'); return true; }
        if (!b.goal) b.goal = { x: this.way.from, z: p.z, gait: this.walk, stop: 0, then: () => { if (this.phase === 'approach') { a.x = this.way.from; a.z = p.z; this.next('face'); } } };
        return true;
      case 'face': {
        if (!this.inBase()) return true;
        const want = Math.abs(this.way.to - a.x) > NEAR_M ? Math.atan2(this.way.to - a.x, 0) : a.yaw, err = wrap(want - a.yaw);
        a.yaw += Math.sign(err) * Math.min(Math.abs(err), LEAP_TURN_RAD_S * dt);
        if (Math.abs(wrap(want - a.yaw)) <= NEAR_RAD) this.next('jump');
        return true;
      }
      case 'jump': {
        if (b.clipName !== this.jump) {
          if (this.from) { this.touchDown(); return true; } // the clip is over: it stands where it landed
          if (!this.asked) { this.asked = true; if (!b.ask(this.jump)) return this.end(false); }
          return true;
        }
        this.from ??= { x: a.x, z: a.z, y: a.y };
        const act = b.animator.action, dur = b.clips.get(this.jump)?.duration ?? 0;
        const u = act && dur > 0 ? Math.min(1, Math.max(0, act.time / dur)) : 1;
        this.carry(u);
        return true;
      }
      case 'land':
        if (!this.inBase()) return true;
        this.next(Math.abs(p.x - a.x) > NEAR_M || Math.abs(p.z - a.z) > NEAR_M ? 'walk' : 'settle');
        return true;
      case 'walk':
        if (!b.goal) b.goal = { x: p.x, z: p.z, gait: this.walk, stop: 0, ...(p.yaw !== undefined ? { stance: () => ({ x: p.x, z: p.z, yaw: p.yaw! }) } : {}), then: () => { if (this.phase === 'walk') this.next('settle'); } };
        return true;
      case 'settle':
        if (p.settle && b.meta.has(p.settle)) {
          if (b.clipName === p.settle && !b.director.queue.length) return this.end(true);
          if (!this.asked) { this.asked = true; b.ask(p.settle); }
          return true;
        }
        return this.end(true);
    }
  }

  /** The leap is cut short (a new route, a goal, a clip): a body in the air is put down where it was going, never left there. */
  finish(): void { if (this.phase === 'jump' && this.from) this.touchDown(); }

  /**
   * Carried along the jump: going up a step it has the top's height by LEAP_LEAD of the clip, crossing slowly at first
   * (its nose never reaches the thing's side below its top: the fox's first try was 15 px into the face cam);
   * coming off one, the mirror: across by then, dropping slowly at first.
   */
  private carry(u: number): void {
    const a = this.body.actor, f = this.from!, p = this.plan, up = p.land >= f.y, lead = easeOut(Math.min(1, u / LEAP_LEAD));
    const sx = up ? easeIn(u) : lead, sy = up ? lead : easeIn(u);
    a.x = f.x + (this.way.to - f.x) * sx;
    a.z = f.z + (p.z - f.z) * sx;
    a.y = f.y + (p.land - f.y) * sy;
  }
  private touchDown(): void {
    const a = this.body.actor;
    a.x = this.way.to; a.z = this.plan.z; a.y = this.plan.land;
    this.from = null;
    this.next('land');
  }
  /** It stands in its base loop with nothing still to play (asked for it once, when it is not on its way there). */
  private inBase(): boolean {
    const b = this.body, base = b.man.base;
    if (b.clipName === base && !b.director.queue.length) return true;
    if (!this.asked && b.placeNow() !== base) { this.asked = true; b.ask(base); }
    return false;
  }
  private next(phase: LeapPhase): void { this.phase = phase; this.t = 0; this.asked = false; }
  private end(ok: boolean): false { this.plan.then?.(ok); return false; }
}
