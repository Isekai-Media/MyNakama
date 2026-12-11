/**
 * The navigator: takes a target from its driver (the director, or a test driver),
 * plans a route over the stage's surfaces (routes.ts) and plays it with clips the companion holds:
 * - walk: the walk loop to a point on its surface;
 * - step: a walk across both surfaces, its stand height eased over the step (no clip of its own);
 * - drop: walk off the edge, fall under gravity in the fall clip, land with the landing clip;
 * - fly: the state machine's short flight (`flyTo`), its altitude folded into the new surface's stand height on landing.
 * A ledge that vanishes underfoot is a drop from where it stands. The fall and landing clips come from the species' data
 * (its flight roles `hover` and `land`; a promoted `drop_landing` is preferred for the landing); none: a plain fall.
 * The life is off while a route plays and back on after.
 * A target may end in a place: `settle` names a posture that needs one (edge_sit, perch). The route
 * goes to the placement its loop clip's `contact` gives on that surface, faces it, and enters the posture by its stand
 * edge, or (a perch-only top, too small to stand on) straight from the landing. A place that does not fit is refused.
 */
import type { CompanionActor } from '../companion/actor.ts';
import type { AirBrake, AirLanding } from '../companion/machine.ts';
import type { JetPlan, ManeuverResult } from '../companion/flight/jetCarrier.ts';
import type { RoamBounds } from '../companion/behaviour.ts';
import type { Surface } from '../contracts/surface.ts';
import type { WorldManifest } from '../contracts/world.ts';
import type { StageFrame } from '../stage/space/frame.ts';
import { lineY } from '../stage/space/contact.ts';
import { planRoute, type AirObject, type Move, type NavAbilities, type NavSurface, type Route } from './routes.ts';
import { placeOnEdge, placeOnFootprint } from './placement.ts';
import { roamX } from '../companion/behaviour.ts';
import { EDGE_NORMALS, type SurfaceSide } from '../contracts/surface.ts';
import { nearestClear, stageSolids, type SolidField } from '../companion/solids.ts';

/**
 * A surface target may name its depth `z` and a `cruise` (round 9 slice A2, the studio's fly op from a top): the route
 * reaches it by a flight at that stand-height level or higher (units), landing at (x, z).
 */
export type NavTarget = ({ surface: string; x?: number; z?: number; cruise?: number; hover?: boolean } | { spot: string }) & {
  /** End in this posture (one that needs a place), placed by its contact. A perch-only top always ends perched. */
  settle?: string;
  /** The heading to perch facing (radians); default the viewer. An edge-sit's heading is the edge's. */
  facing?: number;
};

/** What the navigator needs from the stage (StageView implements it). */
export interface NavHost {
  readonly actor: CompanionActor;
  readonly frame: StageFrame | null;
  readonly surfaces: Surface[];
  readonly world: WorldManifest | null;
  readonly standingOn: string;
  /** Stand it on a surface: the surface's bounds (StageView.placeOn without a move). */
  setStanding(id: string): void;
  /** The walk bounds for a move (and the stage's flight, for a flight). */
  setBounds(walk: RoamBounds | null, flight: boolean): void;
  /** Its stand height on a surface at a point (units): a screen line by its paws, or the surface's height. */
  heightOn(id: string, x: number, z: number): number;
  log(level: 'debug' | 'info' | 'warn', msg: string): void;
}

/** A step is at most this fraction of the standing height (the engine's "step": a walk with a lift). */
const STEP_FRACTION = 0.5;
/** A step's lift eases at this many step heights per second. */
const STEP_RATE = 3;
/** Real gravity, metres per second squared (a fall in model units divides it by the metres per unit). */
const GRAVITY_M = 9.81;
/** The landing clip preferred when the species holds one (the clip requested from the animation package). */
const DROP_LANDING = 'drop_landing';

type Phase = { move: Move; phase: 'start' | 'walk' | 'fall' | 'landing' | 'fly' | 'face' | 'enter'; t: number; vy?: number; from?: number; flew?: boolean };
/** How long a settle waits for its posture before it gives up (the directive dropped), seconds. */
const SETTLE_GIVE_UP_S = 30;
/** Within this (units) of the placement it does not walk there; the last of the way is a settle's placement. */
const PLACE_EPS = 0.02;
const REACTION_LANDING_STEP = 0.05;
type SettlePlan = { ok: true; x: number; z: number; heading: number; entry: 'edge' | 'land' } | { ok: false; reason: string };

export class Navigator {
  private reactionLanding: { surface: string; from: number } | null = null;
  private maneuver: { from: number; flew: boolean } | null = null;
  private queue: Move[] = [];
  private cur: Phase | null = null;
  private lifeWas = true;

  constructor(private readonly host: NavHost) {}

  get busy(): boolean { return !!this.reactionLanding || !!this.maneuver || this.cur !== null || this.queue.length > 0; }

  /**
   * An alert took over a route it could not break off (no certified landing): the moves still queued are dropped; the
   * move under way finishes on its own safe path (a flight lands, a step or a drop completes), and the route then ends
   * where it is, the life given back as the route found it. True when anything was dropped.
   */
  cancel(): boolean {
    if (!this.queue.length) return false;
    this.host.log('info', `navigator: route cancelled, ${this.queue.length} move(s) dropped (${this.queue.map((m) => m.kind).join(', ')})`);
    this.queue = [];
    if (!this.cur) this.finish();
    return true;
  }
  /** While a step, a drop, a fall or a flight plays, the navigator owns the stand height. */
  get controlsHeight(): boolean { return !!this.reactionLanding || !!this.maneuver || (!!this.cur && this.cur.move.kind !== 'walk'); }

  /** Choose the nearest clear standing surface below the brake, then own height until the real landing. */
  landForReaction(brake: AirBrake): AirLanding | null {
    const a = this.host.actor, frame = this.host.frame, field = this.solids(), p = brake.from;
    if (!frame?.flight || !a.metrics()?.air || this.maneuver || a.maneuverState) return null;
    const floor = a.standHeight, altitude = floor + p.y;
    const room = frame.flight.bounds, [left, right] = roamX(room, brake.z);
    // A normal top take-off may start outside the ground flight area (as startBanked already permits).
    // A brake there may hold or come inward, never extend that existing excursion.
    if (brake.x < Math.min(left, p.x) || brake.x > Math.max(right, p.x)
      || brake.z < Math.min(room.z[0], p.z) || brake.z > Math.max(room.z[1], p.z)) return null;
    if (field?.withFloor(floor).airTurning(p.x, p.z, p.y, brake.x, brake.z, p.y)) return null;
    const half = (a.metrics()!.length ?? 0) / 2;
    let best: { surface: string; target: AirLanding; distance: number } | null = null;
    for (const surface of this.host.surfaces) {
      if (!this.standable(surface) || !surface.allows.includes('stand') || !surface.allows.includes('land')) continue;
      // Tops use the navigator's standing-frame contract, not the ground's take-off/landing area.
      const bounds = surface.kind === 'ground' ? frame.flight.landBounds : frame.walk ?? frame.flight.landBounds;
      const pad = surface.kind === 'ground' ? 0 : half;
      const inside = (x: number, z: number) => {
        const [lo, hi] = roamX(bounds, z);
        return x >= Math.max(lo, surface.x[0] / this.mpu + pad) && x <= Math.min(hi, surface.x[1] / this.mpu - pad)
          && z >= Math.max(bounds.z[0], surface.z[0] / this.mpu) && z <= Math.min(bounds.z[1], surface.z[1] / this.mpu);
      };
      const clear = (x: number, z: number) => {
        const y = this.host.heightOn(surface.id, x, z), at = field?.withFloor(y);
        return y <= altitude + PLACE_EPS && (!at || (!at.column(x, z, altitude - y) && !at.hiddenStanding(x, z)
          && !at.airTurning(brake.x, brake.z, altitude - y, x, z, altitude - y)));
      };
      const spot = nearestClear(brake.x, brake.z, clear, inside, p, { step: REACTION_LANDING_STEP, reach: frame.visible.width });
      if (!spot) continue;
      const y = this.host.heightOn(surface.id, spot.x, spot.z);
      const distance = Math.hypot(spot.x - brake.x, spot.z - brake.z, altitude - y);
      if (!best || distance < best.distance) best = { surface: surface.id, target: { ...spot, land: y - floor }, distance };
    }
    if (!best) return null; // no certified short descent: keep the existing safe route
    if (!this.busy) { this.lifeWas = a.lifeOn; a.setLife(false); }
    this.cur = null; this.queue = [];
    this.reactionLanding = { surface: best.surface, from: floor };
    this.host.log('info', `navigator: event breaks off to '${best.surface}' at x ${best.target.x.toFixed(2)}, z ${best.target.z.toFixed(2)}`);
    return best.target;
  }

  /** Ordinary flight ownership, with the actor reserving an authored cruise before its ground landing. */
  reserveManeuver(_plan: JetPlan, begin: () => ManeuverResult): ManeuverResult {
    if (this.busy) return { ok: false, reason: 'busy' };
    const a = this.host.actor;
    this.startFlightBounds();
    const result = begin();
    if (!result.ok) { this.host.setStanding(this.host.standingOn); return result; }
    this.lifeWas = a.lifeOn; a.setLife(false);
    this.maneuver = { from: a.standHeight, flew: a.state.flying };
    return result;
  }

  private startFlightBounds(): void { this.host.setBounds(this.host.frame?.walk ?? null, true); }

  private get mpu(): number { return this.host.actor.data.metresPerUnit ?? 1; }

  /** Plan a route to the target and start it. Refused while one plays, or when no route exists (with the reason). */
  goTo(target: NavTarget): Route {
    if (this.busy) return { ok: false, reason: 'a route is already under way' };
    const r0 = this.resolve(target);
    if (!r0) return { ok: false, reason: `unknown target ${JSON.stringify(target)}` };
    // Only where it would stand inside the frame (the stage proof: a spot beyond the frame at a small size).
    const framed = this.inFrame(r0, 'spot' in target ? target.spot : null);
    if (!framed.ok) { this.host.log('info', `navigator: ${framed.reason}`); return framed; }
    const b = this.host.actor.swept();
    if (!b) return { ok: false, reason: 'the companion is not placed' };
    // C6: a goal inside a solid, or hidden behind one, moves along its surface to the nearest clear spot (or is refused).
    // A peek spot starts hidden by design: exempt from the hidden rule, never from the inside one.
    const peek = 'spot' in target && this.spotKind(target.spot) === 'peek';
    const tz = 'surface' in target ? target.z : undefined, cruise = 'surface' in target ? target.cruise : undefined;
    const clear = this.clearGoal(r0.surface, framed.x, tz ?? b.z, 'spot' in target ? `'${target.spot}'` : `'${r0.surface}' at x ${framed.x.toFixed(2)}`, peek);
    if (!clear.ok) { this.host.log('info', `navigator: ${clear.reason}`); return clear; }
    const t = { surface: r0.surface, x: clear.x, ...(tz !== undefined ? { z: tz } : {}), ...(cruise !== undefined ? { cruise } : {}) };
    // A place to end in: asked for, or a perch-only top (it cannot stand there, so it perches).
    const dest = this.host.surfaces.find((s) => s.id === t.surface);
    const settle = target.settle ?? (dest && !this.standable(dest) ? this.perchPosture() ?? undefined : undefined);
    let plan: SettlePlan | null = null;
    if (settle) {
      plan = this.settlePlan(t.surface, settle, target.facing);
      if (plan.ok) {
        const placed = this.inFrame({ surface: t.surface, x: plan.x }, `${settle} on ${t.surface}`, plan.z);
        if (!placed.ok) plan = placed;
      }
      if (!plan.ok) { this.host.log('info', `navigator: ${plan.reason}`); return plan; }
    } else if (dest && !this.standable(dest)) {
      return { ok: false, reason: `'${dest.id}' is too small to stand on and it holds no perch` };
    }
    const to = plan?.ok ? { surface: t.surface, x: plan.x, z: plan.z } : t;
    const route = planRoute(this.navSurfaces(), { surface: this.host.standingOn, x: b.x, z: b.z }, to, this.abilities());
    if (!route.ok) { this.host.log('info', `navigator: ${route.reason}`); return route; }
    if ('surface' in target && target.hover) {
      // A hover over the surface (a hover hold): the route's last move is the flight there, held in the air.
      const last = route.moves[route.moves.length - 1];
      if (last?.kind !== 'fly') return { ok: false, reason: `it cannot reach that point in the air from '${this.host.standingOn}'` };
      last.hover = true;
    }
    if (plan?.ok && settle) {
      // A top that takes no walk (the face-cam top, round 8): the settle places it by the clip's contact, as on a perch-only
      // top; a walk across it there was dropped by the machine a base loop later, twice (24 s before the edge-sit).
      const last = route.moves[route.moves.length - 1];
      if (last?.kind === 'walk' && last.surface === t.surface && dest && dest.kind !== 'ground' && !dest.allows.includes('walk')) route.moves.pop();
      route.moves.push({ kind: 'settle', surface: t.surface, posture: settle, x: plan.x, z: plan.z, heading: plan.heading, entry: plan.entry });
    }
    return this.begin(route, t.surface);
  }

  /**
   * The flight degrade (the ruling §1): go to the target, or, when it cannot be reached (no room to fly up to it, or
   * it lies beyond the frame), as near to it as it can get by walks, steps and drops: of every place it can reach inside
   * the frame, the one nearest the target (across, then in height). Refused only when it can reach nowhere at all.
   */
  goToward(target: NavTarget): Route {
    const direct = this.goTo(target);
    if (direct.ok || this.busy) return direct;
    const want = this.resolve(target), b = this.host.actor.swept();
    if (!want || !b) return direct;
    const mpu = this.mpu, wantY = (this.host.surfaces.find((s) => s.id === want.surface)?.y ?? 0) / mpu;
    const navs = this.navSurfaces(), a = this.abilities();
    let best: { route: Extract<Route, { ok: true }>; surface: string; score: number } | null = null;
    for (const s of this.host.surfaces) {
      if (!this.standable(s)) continue;
      const framed = this.inFrame({ surface: s.id, x: want.x }, null);
      if (!framed.ok) continue;
      // C6: as near as the solids allow too (the nearest clear spot on its own side of one), never inside or hidden.
      const fit = this.clearGoal(s.id, framed.x, b.z, `toward the target, '${s.id}' at x ${framed.x.toFixed(2)}`);
      if (!fit.ok) continue;
      const route = planRoute(navs, { surface: this.host.standingOn, x: b.x, z: b.z }, { surface: s.id, x: fit.x }, a);
      if (!route.ok) continue;
      const score = Math.abs(fit.x - want.x) + Math.abs(s.y / mpu - wantY);
      if (!best || score < best.score) best = { route, surface: s.id, score };
    }
    if (!best) return direct;
    this.host.log('info', `navigator: ${direct.reason}; going as near as it can instead`);
    return this.begin(best.route, best.surface);
  }

  /** Start a planned route: the life off while it plays, back on after. */
  private begin(route: Extract<Route, { ok: true }>, to: string): Route {
    this.queue = [...route.moves];
    this.lifeWas = this.host.actor.lifeOn;
    this.host.actor.setLife(false);
    this.host.log('info', `navigator: to '${to}' by ${route.moves.map((m) => m.kind).join(', ') || 'nothing (already there)'}`);
    if (!this.queue.length) this.finish();
    return route;
  }

  /** The surface underfoot vanished: fall from where it stands to `to`, and land. */
  fallTo(to: string): void {
    const b = this.host.actor.swept();
    this.queue = [];
    if (!this.cur) { this.lifeWas = this.host.actor.lifeOn; this.host.actor.setLife(false); }
    const x = b?.x ?? 0;
    this.cur = { move: { kind: 'drop', from: '', to, side: 'xMax', edgeX: x, landX: x }, phase: 'fall', t: 0, vy: 0 };
    this.host.actor.fall(this.fallClip());
  }

  update(dt: number): void {
    if (this.reactionLanding) {
      const a = this.host.actor;
      if (!a.state.flying) {
        a.setStandHeight(this.reactionLanding.from + a.takeAltitude());
        this.host.setStanding(this.reactionLanding.surface);
        this.reactionLanding = null; this.finish();
      }
      return;
    }
    if (this.maneuver) {
      const a = this.host.actor, reservation = this.maneuver;
      reservation.flew ||= a.state.flying;
      if (!a.state.flying && !a.maneuverState) {
        if (reservation.flew) { a.setStandHeight(reservation.from + a.takeAltitude()); this.host.setStanding('ground'); }
        else this.host.setStanding(this.host.standingOn);
        this.maneuver = null; this.finish();
      }
      return;
    }
    if (!this.cur) {
      const next = this.queue.shift();
      if (!next) return;
      this.cur = { move: next, phase: 'start', t: 0 };
    }
    const c = this.cur;
    c.t += dt;
    switch (c.move.kind) {
      case 'walk': return this.walk(c, c.move);
      case 'step': return this.step(c, c.move, dt);
      case 'drop': return this.drop(c, c.move, dt);
      case 'fly': return this.fly(c, c.move);
      case 'settle': return this.settle(c, c.move);
    }
  }

  private walk(c: Phase, m: Extract<Move, { kind: 'walk' }>): void {
    const a = this.host.actor;
    if (c.phase === 'start') { a.direct({ kind: 'walkTo', x: m.toX, z: m.toZ ?? a.swept()!.z }); c.phase = 'walk'; return; }
    if (a.idle) this.next();
  }

  private step(c: Phase, m: Extract<Move, { kind: 'step' }>, dt: number): void {
    const a = this.host.actor, from = this.surface(m.from), to = this.surface(m.to);
    if (c.phase === 'start') {
      const half = (a.metrics()?.length ?? 0) / 2, mpu = this.mpu;
      const x0 = Math.min(from.x[0], to.x[0]) / mpu + half, x1 = Math.max(from.x[1], to.x[1]) / mpu - half;
      this.host.setBounds({ x: [Math.min(x0, x1), Math.max(x0, x1)], z: [Math.min(from.z[0], to.z[0]) / mpu, Math.max(from.z[1], to.z[1]) / mpu] }, false);
      a.direct({ kind: 'walkTo', x: m.toX, z: a.swept()!.z });
      c.phase = 'walk';
    }
    // The lift eases toward the surface under the body's centre: a step up or down as it crosses the edge.
    const b = a.swept()!, mpu = this.mpu, onTo = b.x * mpu >= to.x[0] && b.x * mpu <= to.x[1];
    const want = this.host.heightOn(onTo ? to.id : from.id, b.x, b.z);
    const rate = STEP_RATE * Math.max(Math.abs(want - a.standHeight), STEP_FRACTION * (a.metrics()?.standingHeight ?? 1) * 0.1);
    a.setStandHeight(a.standHeight + Math.max(-rate * dt, Math.min(rate * dt, want - a.standHeight)));
    if (a.idle && Math.abs(want - a.standHeight) < 1e-4) { a.setStandHeight(want); this.host.setStanding(to.id); this.next(); }
  }

  private drop(c: Phase, m: Extract<Move, { kind: 'drop' }>, dt: number): void {
    const a = this.host.actor;
    if (c.phase === 'start') {
      const from = this.surface(m.from), mpu = this.mpu, half = (a.metrics()?.length ?? 0) / 2;
      const lo = Math.min(from.x[0] / mpu + half, m.landX), hi = Math.max(from.x[1] / mpu - half, m.landX);
      this.host.setBounds({ x: [lo, hi], z: [from.z[0] / mpu, from.z[1] / mpu] }, false);
      a.direct({ kind: 'walkTo', x: m.landX, z: a.swept()!.z });
      c.phase = 'walk';
      return;
    }
    if (c.phase === 'walk') {
      const x = a.swept()!.x, out = m.side === 'xMin' ? m.edgeX - x : x - m.edgeX;
      if (out > 0) { a.fall(this.fallClip()); c.phase = 'fall'; c.vy = 0; }
      else if (a.idle) this.next(); // stopped short of the edge (no walk): nothing to fall from
      return;
    }
    if (c.phase === 'fall') {
      const b = a.swept()!, floor = this.host.heightOn(m.to, b.x, b.z);
      c.vy = (c.vy ?? 0) + (GRAVITY_M / this.mpu) * dt;
      const h = a.standHeight - c.vy * dt;
      if (h > floor) { a.setStandHeight(h); return; }
      a.setStandHeight(floor);
      a.land(this.landClip());
      this.host.setStanding(m.to);
      c.phase = 'landing';
      return;
    }
    if (a.idle) this.next();
  }

  private fly(c: Phase, m: Extract<Move, { kind: 'fly' }>): void {
    const a = this.host.actor;
    if (c.phase === 'start') {
      const from = a.standHeight, to = this.host.heightOn(m.to, m.toX, m.toZ);
      c.from = from;
      this.startFlightBounds();
      a.direct({ kind: 'flyTo', x: m.toX, z: m.toZ, cruise: Math.max(m.cruise, from, to) - from, land: to - from, ...(m.hover ? { hold: true } : {}) });
      c.phase = 'fly';
      return;
    }
    if (m.hover && a.hoverHolding) {
      // Held over the surface below: it now stands on that surface's frame, its altitude rebased so nothing moves.
      const floor = this.host.heightOn(m.to, m.toX, m.toZ), by = (c.from ?? 0) - floor;
      a.rebaseAltitude(by);
      a.setStandHeight(floor);
      this.host.setStanding(m.to);
      this.host.log('info', `navigator: holds in the air over '${m.to}'`);
      this.next();
      return;
    }
    if (a.state.flying) { c.flew = true; return; }
    if (c.flew) {
      // Landed: it stands on the target from the landing's last frame, not once idle (slice E: the landing's facing
      // pivot kept it 0.75 s at the ground's height on the face-cam top, its shadow on the floor under the box, and a
      // re-layout then moved it out of the box: the pop at 287.9 s). The pivot plays on.
      a.setStandHeight((c.from ?? 0) + a.takeAltitude());
      this.host.setStanding(m.to);
      this.next();
      return;
    }
    // A flight that never took off has not arrived (slice C: it was set down on the target at its own x): once the
    // directive is spent (idle), the route ends where it is, said once.
    if (a.idle) {
      this.host.log('warn', `navigator: the flight to '${m.to}' did not take off; it stays on '${this.host.standingOn}'`);
      this.host.setStanding(this.host.standingOn);
      this.finish();
    }
  }

  /** Go to the placement, face its heading, enter the posture (by its edge, or straight from a landing), wait for it. */
  private settle(c: Phase, m: Extract<Move, { kind: 'settle' }>): void {
    const a = this.host.actor;
    if (c.phase === 'start') {
      const b = a.swept()!;
      c.phase = 'face';
      // On a top that takes no walk (round 8, the face-cam top) it is placed by the contact at once: a walk the machine drops.
      const s = this.host.surfaces.find((q) => q.id === m.surface), walks = !s || s.kind === 'ground' || s.allows.includes('walk');
      if (walks && m.entry === 'edge' && Math.hypot(b.x - m.x, b.z - m.z) > PLACE_EPS) { a.direct({ kind: 'walkTo', x: m.x, z: m.z }); c.phase = 'walk'; }
      return;
    }
    if (c.phase === 'walk') { if (a.idle) c.phase = 'face'; return; }
    if (c.phase === 'face') {
      a.relocate(m.x, m.z); // the last of the way (under half a stride after a walk): the clip plays on, uncut
      if (!a.turnTo(m.heading)) a.face(m.heading); // an eased, head-led pivot (the D-A addendum); a snap only when it cannot pivot now
      a.direct(m.entry === 'edge' ? { kind: 'posture', to: m.posture } : { kind: 'settle', posture: m.posture });
      c.phase = 'enter';
      c.t = 0;
      return;
    }
    if (a.state.posture === m.posture && a.state.mode === 'rest') { this.host.log('info', `navigator: settled into '${m.posture}' on '${m.surface}'`); this.next(); return; }
    if (c.t > SETTLE_GIVE_UP_S) { this.host.log('warn', `navigator: '${m.posture}' did not start on '${m.surface}'; it stays standing`); this.next(); }
  }

  /**
   * The postures (that need a place) the companion can take on a surface where it is: the director's choice when it
   * settles near a ledge. Empty on the ground (no drop) and where no contact fits.
   */
  offers(surfaceId: string): string[] {
    return this.placePostures().filter((p) => this.settlePlan(surfaceId, p).ok);
  }

  /** Where and how a posture that needs a place goes on a surface, or why it cannot. */
  private settlePlan(surfaceId: string, posture: string, facing = 0): SettlePlan {
    const a = this.host.actor, spec = a.data.behaviour.postures?.states[posture];
    if (!spec?.needs) return { ok: false, reason: `'${posture}' is not a posture that needs a place` };
    if (!a.postureNames.includes(posture)) return { ok: false, reason: `it cannot '${posture}' (its clips are not held)` };
    const c = a.data.contacts?.[spec.loop];
    if (!c) return { ok: false, reason: `'${spec.loop}' declares no contact` };
    const s = this.host.surfaces.find((q) => q.id === surfaceId);
    if (!s) return { ok: false, reason: `no surface '${surfaceId}'` };
    if (!s.allows.includes(spec.needs)) return { ok: false, reason: `'${s.id}' does not allow ${spec.needs}` };
    const mpu = this.mpu, standable = this.standable(s);
    if (spec.needs === 'perch') {
      if (c.kind !== 'footprint') return { ok: false, reason: `'${spec.loop}' declares no footprint` };
      const p = placeOnFootprint(c, s, mpu, facing);
      if (!p) return { ok: false, reason: `'${s.id}' is too small for '${spec.loop}' (its footprint does not fit the top)` };
      return { ok: true, x: p.x, z: p.z, heading: p.heading, entry: standable ? 'edge' : 'land' };
    }
    if (c.kind !== 'edge') return { ok: false, reason: `'${spec.loop}' declares no edge` };
    // The drop side whose placement faces the viewer most (a side edge faces it; the front edge sits along it).
    const drops = (['xMin', 'xMax', 'zNear', 'zFar'] as SurfaceSide[]).filter((k) => s.edges[k] === 'drop');
    if (!drops.length) return { ok: false, reason: `'${s.id}' has no drop edge to sit on` };
    const fits = drops.map((k) => placeOnEdge(c, s, k, mpu)).filter((p): p is NonNullable<typeof p> => p !== null);
    if (!fits.length) {
      const run = Math.max(...drops.map((k) => (EDGE_NORMALS[k][0] !== 0 ? s.z[1] - s.z[0] : s.x[1] - s.x[0])));
      return { ok: false, reason: `no drop edge of '${s.id}' is long enough for '${spec.loop}' (its longest run ${run.toFixed(2)} m, the sit needs ${((c.along[1] - c.along[0]) * mpu).toFixed(2)} m)` };
    }
    if (!standable) return { ok: false, reason: `'${s.id}' is too small to stand on, so it cannot sit down on its edge` };
    const p = fits.reduce((best, q) => (Math.abs(Math.atan2(Math.sin(q.heading), Math.cos(q.heading))) < Math.abs(Math.atan2(Math.sin(best.heading), Math.cos(best.heading))) ? q : best));
    return { ok: true, x: p.x, z: p.z, heading: p.heading, entry: 'edge' };
  }

  /** Does a surface hold the companion standing? Its longer side must take the body's length (a perch-only top does not). */
  private standable(s: Surface): boolean {
    if (s.kind === 'ground') return true;
    const length = (this.host.actor.metrics()?.length ?? 0) * this.mpu;
    return Math.max(s.x[1] - s.x[0], s.z[1] - s.z[0]) >= length - 1e-9;
  }

  /** The postures that need a place, from the species' data. */
  private placePostures(): string[] {
    const states = this.host.actor.data.behaviour.postures?.states ?? {};
    return Object.keys(states).filter((n) => states[n]!.needs);
  }
  private perchPosture(): string | null {
    const states = this.host.actor.data.behaviour.postures?.states ?? {};
    return Object.keys(states).find((n) => states[n]!.needs === 'perch') ?? null;
  }

  private next(): void {
    this.cur = null;
    if (!this.queue.length) this.finish();
  }

  private finish(): void {
    this.cur = null;
    this.queue = [];
    this.host.actor.setLife(this.lifeWas);
  }

  private fallClip(): string | null { return this.host.actor.data.behaviour.flight?.clips.hover ?? null; }
  private landClip(): string | null {
    const held = this.host.actor.clipDurations;
    if (held.has(DROP_LANDING)) return DROP_LANDING;
    return this.host.actor.data.behaviour.flight?.clips.land ?? null;
  }

  private surface(id: string): Surface {
    const s = this.host.surfaces.find((q) => q.id === id);
    if (!s) throw new Error(`navigator: no surface '${id}'`);
    return s;
  }

  /**
   * Where on a surface it may stand inside the frame (the frame's walk range at the surface's depth: the standing body
   * whole on screen). A named place (`exact`) outside it is refused; a surface target is clamped to its part inside.
   * No frame yet: as asked.
   */
  private inFrame(t: { surface: string; x: number }, exact: string | null, zAt?: number): { ok: true; x: number } | { ok: false; reason: string } {
    const f = this.host.frame, s = this.host.surfaces.find((q) => q.id === t.surface);
    if (!f?.walk || !s) return { ok: true, x: t.x };
    const mpu = this.mpu, w = f.walk;
    const z = Math.min(w.z[1], Math.max(w.z[0], zAt ?? (s.z[0] + s.z[1]) / 2 / mpu));
    const [lo, hi] = roamX(w, z);
    if (exact !== null) {
      return t.x >= lo - 1e-6 && t.x <= hi + 1e-6 ? { ok: true, x: t.x } : { ok: false, reason: `'${exact}' is outside the frame at this size (at x ${t.x.toFixed(2)} u; the frame holds it within ${lo.toFixed(2)} to ${hi.toFixed(2)} u)` };
    }
    const a = Math.max(lo, s.x[0] / mpu), b = Math.min(hi, s.x[1] / mpu);
    if (a > b) return { ok: false, reason: `'${s.id}' is outside the frame at this size` };
    return { ok: true, x: Math.min(b, Math.max(a, t.x)) };
  }

  /** A target as a surface and a point (units): a named spot is the surface its position stands on. */
  private resolve(t: NavTarget): { surface: string; x: number } | null {
    const mpu = this.mpu, here = this.host.actor.swept()?.x ?? 0;
    if ('spot' in t) {
      const spot = (this.host.world as (WorldManifest & { spots?: Array<{ id: string; pos: [number, number, number] }> }) | null)?.spots?.find((s) => s.id === t.spot);
      if (!spot) return null;
      const [x, y, z] = spot.pos;
      const on = this.host.surfaces.find((s) => s.kind !== 'ground' && Math.abs(s.y - y) < 0.02 && x >= s.x[0] && x <= s.x[1] && z >= s.z[0] && z <= s.z[1]);
      return { surface: on?.id ?? 'ground', x: x / mpu };
    }
    const s = this.host.surfaces.find((q) => q.id === t.surface);
    if (!s) return null;
    const x = t.x ?? (s.id === this.host.standingOn ? here : (s.x[0] + s.x[1]) / 2 / mpu);
    return { surface: s.id, x };
  }

  /** The solids the routes plan against: the life's own, else the stage's world (the stage may not have handed them yet). */
  private solids(): SolidField | null {
    const a = this.host.actor;
    return a.solidField ?? a.solidFieldFor(stageSolids(this.host.world, this.host.frame, this.mpu));
  }

  /** A goal standing at x on a surface (depth z): kept when clear, moved along the surface to the nearest clear x, else refused. */
  private spotKind(id: string): string | undefined {
    return (this.host.world as (WorldManifest & { spots?: Array<{ id: string; kind?: string }> }) | null)?.spots?.find((s) => s.id === id)?.kind;
  }

  private clearGoal(surface: string, x: number, z: number, label: string, hiddenOk = false): { ok: true; x: number } | { ok: false; reason: string } {
    const s = this.host.surfaces.find((q) => q.id === surface), f = this.solids();
    if (!s || !f) return { ok: true, x };
    const mpu = this.mpu, half = (this.host.actor.metrics()?.length ?? 0) / 2, at = f.withFloor(s.y / mpu);
    const hidden = (px: number, pz: number) => (hiddenOk ? null : at.hiddenStanding(px, pz));
    const blocker = at.standing(x, z) ?? hidden(x, z);
    if (!blocker) return { ok: true, x };
    const lo = s.x[0] / mpu + (s.kind === 'ground' ? 0 : half), hi = s.x[1] / mpu - (s.kind === 'ground' ? 0 : half);
    const here = this.host.actor.swept();
    const spot = nearestClear(x, z, (px, pz) => !at.standing(px, pz) && !hidden(px, pz), (px, pz) => Math.abs(pz - z) < 1e-9 && px >= lo && px <= hi && this.inFrame({ surface, x: px }, null).ok, here ? { x: here.x, z: here.z } : undefined);
    const why = at.standing(x, z) ? `is inside '${blocker.id}'` : `is hidden behind '${blocker.id}'`;
    if (!spot) return { ok: false, reason: `${label} ${why}, and no clear spot on '${surface}' near it` };
    this.host.log('info', `navigator: ${label} ${why}: the goal moves to x ${spot.x.toFixed(2)}`);
    return { ok: true, x: spot.x };
  }

  private navSurfaces(): NavSurface[] {
    const mpu = this.mpu;
    return this.host.surfaces.map((s) => ({ id: s.id, kind: s.kind, y: s.y / mpu, x: [s.x[0] / mpu, s.x[1] / mpu], z: [s.z[0] / mpu, s.z[1] / mpu], edges: s.edges, standable: this.standable(s) }));
  }

  private abilities(): NavAbilities {
    const a = this.host.actor, body = a.metrics(), f = this.host.frame, mpu = this.mpu;
    const air: AirObject[] = (this.host.world?.airObjects ?? []).map((o) => ({ id: o.id, x: o.center[0] / mpu, y: o.center[1] / mpu, z: o.center[2] / mpu, r: o.radiusM / mpu }));
    let flight: NavAbilities['flight'];
    if (!f || !body?.air) flight = { ok: false, reason: 'it cannot fly' };
    else if (!f.flight) flight = { ok: false, reason: `the stage has no room to hover (${f.notes.join('; ') || 'no flight bounds'})` };
    else if (a.flightUnavailable && !/stage/.test(a.flightUnavailable)) flight = { ok: false, reason: a.flightUnavailable };
    else flight = { ok: true, topY: lineY(f, f.ceilingPx), hoverTop: body.air.yMax, hoverBottom: body.air.yMin, radius: body.air.radius };
    return { walk: !a.walkUnavailable || /stage/.test(a.walkUnavailable), stepMax: STEP_FRACTION * (body?.standingHeight ?? 0), halfLength: (body?.length ?? 0) / 2, flight, airObjects: air, solids: this.solids() };
  }
}
