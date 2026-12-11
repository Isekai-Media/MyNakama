/**
 * A flier's way through the air to a point (slice C: over an obstacle, up on to a
 * perch, down off it). The clips are the package's own and play as they always do (`locomotion.flight`: up into the
 * hover, the forward flight across, the hover again, down out of it); the flight's feel is theirs and is not changed
 * here. What this adds is the one thing a clip cannot know: the height of the ground under the body (`actor.y`), which
 * the route carries while the body is in the air, so it can cross ABOVE a thing and stand on TOP of another.
 *
 * The route, phase by phase, each waiting for the one before: `up` (the hover, then straight up to the cruise height),
 * `turn` (in the hover, to face the way), `cross` (forward flight to the point, arriving into the hover), `align` (the
 * last centimetres, hovering), `face` (to the camera), `down` (straight down to the landing height), `land` (out of the
 * hover on to its feet) and `settle` (the posture it was sent to rest in, when one was named). Height changes only in
 * the hover, so a body never climbs or sinks while it travels across: the stage plans the cruise above what it crosses.
 */
import type { Body } from './body.ts';
import type { LeapWay } from './leap.ts';

/** Where the route goes: a point, the height it crosses at, the height it lands on, and a posture to settle in. */
export interface AirPlan {
  x: number; z: number;
  /** The height of the ground under it while it crosses, metres (its base: the clip's own lift is on top). */
  cruise: number;
  /** The height it lands on: 0 is the floor, a perch's top otherwise. */
  land: number;
  /** A loop to settle into once it stands (a perch's sit), none: it stands. */
  settle?: string | null;
  /** The heading it ends on (0 faces the camera). */
  yaw?: number;
  /** Once it stands where it was sent (true), or the route gave up (false). */
  then?: (ok: boolean) => void;
  /**
   * Hold in the air (fix round 1: a way shut by a solid, or no floor to come down on): it climbs or sinks to `cruise`
   * where it is and hovers there until another plan replaces it. No time limit; `x`, `z` and `land` are not used.
   */
  hold?: boolean;
  /**
   * Arrive and hover (the places of the picture: an air place, a spot in the air): it crosses at `cruise`, comes to
   * `land` and holds there in the hover, never touching down, until another plan replaces it.
   */
  hover?: boolean;
  /** A ground body's jump (leap.ts): where it takes off on the surface it stands on, and touches down on the other. */
  leap?: LeapWay;
}
type AirPhase = 'up' | 'turn' | 'cross' | 'align' | 'face' | 'down' | 'land' | 'settle' | 'hold';

/** Straight up or down in the hover, metres a second at the authoring pipeline's body scale (a 0.68 m body; a bigger one climbs faster). */
const AIR_CLIMB_M_S = 0.9;
/** Turning in the hover, radians a second. */
const AIR_TURN_RAD_S = 2.5;
/** The last centimetres in the hover, metres a second (body scale). */
const AIR_ALIGN_M_S = 0.5;
/** A flight stops within this (metres) of the point it was aimed at, a re-aim a few centimetres ahead mid-cruise included. */
export const AIR_AIM_TOL_M = 0.01;
/** Within this (metres) of a height or a point it is there; within this (radians) of a heading it faces it. */
const NEAR_M = 1e-3, NEAR_RAD = 0.02;
/** A cross shorter than this (body scales) is hovered across, not flown. */
const SHORT_CROSS_S = 0.6;
/** A phase not done in this long ends the route (seconds): a road the body cannot take never holds it. */
const AIR_PHASE_MAX_S = 20;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (v: number, to: number, step: number) => (Math.abs(to - v) <= step ? to : v + Math.sign(to - v) * step);

export class AirRoute {
  phase: AirPhase = 'up';
  private t = 0;
  private asked: string | null = null;

  constructor(readonly plan: AirPlan, private readonly body: Body, private readonly hover: string, private readonly forward: string) {}

  /** One frame, before the body steps. False once the route is over (done or given up). */
  step(dt: number): boolean {
    const b = this.body, a = b.actor, p = this.plan;
    // Outside the cross (its goal steers it there) the speed it still carries eases out up to the plan's point, never past it.
    if (this.phase !== 'cross') b.carryTo = { x: p.x, z: p.z };
    if (this.phase === 'hold') { this.inLoop(this.hover); return true; } // until replaced
    if ((this.t += dt) > AIR_PHASE_MAX_S) return this.end(false);
    if (b.director.react) return true; // an alert cut in: it plays where the body is; the route goes on after it
    const climb = AIR_CLIMB_M_S * b.S * dt;
    switch (this.phase) {
      case 'up':
        if (!this.inLoop(this.hover)) return true;
        a.y = toward(a.y, p.cruise, climb);
        if (Math.abs(a.y - p.cruise) <= NEAR_M) this.next(p.hold ? 'hold' : Math.hypot(p.x - a.x, p.z - a.z) < NEAR_M ? 'face' : 'turn');
        return true;
      case 'turn': {
        if (!this.inLoop(this.hover)) return true;
        const want = Math.atan2(p.x - a.x, p.z - a.z), err = wrap(want - a.yaw);
        a.yaw += Math.sign(err) * Math.min(Math.abs(err), AIR_TURN_RAD_S * dt);
        if (Math.abs(wrap(want - a.yaw)) <= NEAR_RAD) this.next(Math.hypot(p.x - a.x, p.z - a.z) < SHORT_CROSS_S * b.S ? 'align' : 'cross');
        return true;
      }
      case 'cross':
        a.y = p.cruise;
        if (!b.goal) {
          const goal = { x: p.x, z: p.z, gait: this.forward, stop: 0, rest: this.hover, then: () => { if (this.phase === 'cross') this.next('align'); } };
          b.goal = goal;
        }
        return true;
      case 'align': {
        if (!this.inLoop(this.hover)) return true;
        const dx = p.x - a.x, dz = p.z - a.z, dist = Math.hypot(dx, dz), step = AIR_ALIGN_M_S * b.S * dt;
        if (dist <= step) { a.x = p.x; a.z = p.z; this.next('face'); } else { a.x += (dx / dist) * step; a.z += (dz / dist) * step; }
        return true;
      }
      case 'face': {
        const want = p.yaw ?? 0, err = wrap(want - a.yaw);
        a.yaw += Math.sign(err) * Math.min(Math.abs(err), AIR_TURN_RAD_S * dt);
        if (Math.abs(wrap(want - a.yaw)) <= NEAR_RAD) this.next('down');
        return true;
      }
      case 'down':
        if (!this.inLoop(this.hover)) return true;
        a.y = toward(a.y, p.land, climb);
        if (Math.abs(a.y - p.land) <= NEAR_M) { a.y = p.land; if (this.aloft()) return this.end(true); this.next(p.hover ? 'hold' : 'land'); }
        return true;
      case 'land':
        if (this.aloft()) return this.end(true); // air only set while it came down: it stays in the hover
        if (!this.inLoop(b.man.base)) return true;
        if (!p.settle || !b.meta.has(p.settle)) return this.end(true);
        this.next('settle');
        return true;
      case 'settle':
        if (!this.inLoop(p.settle!)) return true;
        return this.end(true);
    }
  }

  /** The body stands in this loop with nothing still to play; asked for it (once a phase) when it is not on its way. */
  private inLoop(loop: string): boolean {
    const b = this.body, q = b.director.queue;
    if (b.clipName === loop && !q.length) return true;
    if (this.asked !== loop || (b.placeNow() !== loop && !q.length)) { this.asked = loop; b.ask(loop); }
    return false;
  }

  /**
   * Air only (body.ts `airOnly`) and nothing to settle into: the route ends in the hover where it came down, never on
   * its feet. A told place's flight that was still on its way when the Air range came landed after it (the face cam's
   * no-go made the way to the centre longer; card B1 round 2). A route told to settle (a perch's sit) lands, as told.
   */
  private aloft(): boolean {
    const p = this.plan, b = this.body;
    return !!b.airOnly && !p.hover && !p.hold && !(p.settle && b.meta.has(p.settle)) && b.clipName === this.hover && !b.director.queue.length;
  }

  /** It hovers where it is, holding (a `hold` plan at its height). */
  get holding(): boolean { return this.phase === 'hold'; }

  private next(phase: AirPhase): void { this.phase = phase; this.t = 0; this.asked = null; }
  private end(ok: boolean): false { this.plan.then?.(ok); return false; }
}
