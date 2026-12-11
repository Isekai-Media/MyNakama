/**
 * The stride-locked controller: the authoring pipeline's `StrideLock` (its controller.js),
 * ported, not redesigned. One rule: the body never moves unless the legs moved it. Each frame the gait's phase goes
 * forward, and the body goes forward by what the feet's table (extract.ts) says that slice of the cycle is worth, times
 * the gait's share of the pose. Speed is never eased on its own, so it cannot drift from the legs.
 *   start   the gait fades in held on the moment its grounded feet are where the stand has them, then the cycle runs
 *   move    walk, or walk then run blended in step; the heading turns no faster than the speed allows (an arc, not a spin)
 *   stop    the cycle eases on to a stop moment, holds it, and fades to the stand
 *   turn    the stepped turn: the body turned at a set pace, the turn clip as a gesture, the foot lock stepping the feet
 * The tables are keyed by ROLE (walk, run, turnLeft, turnRight); `run` is whichever faster gait the walk changes to.
 *
 * Nakama's differences: it writes the body's actor directly (the authoring pipeline pinned its kit's settle), and the body's own move
 * (body.ts `moveActor`) only carries the actor on to the node while the lock has it; `pivot` stays [0, 0], the origin
 * (the stage plans from it; card C1); the authoring pipeline's lengths are node-local metres, so the move is times `unit()` (the node's
 * scale in its parent) and a distance to the goal is divided by it.
 * Card C2b, ruling (a), the brake: a braked goal (an ordered place, body.ts `Goal.brake`) is never carried past its point.
 * Its stop moment is chosen SHORT of the spot (the last one before it, where the authoring pipeline takes the nearest, up to half a
 * stride past), and no frame's move carries the body past the point along its heading (B5's guard, `moveActor`): on a
 * way shorter than the walk's first stop the feet slide the last of it. With `brakeOver` (a companion that lands, the
 * fox) the next stop moment is taken when it lands no further past than that, and the guard holds it at the point. A run comes down to the walk `runMinDist` out.
 */
import type * as THREE from 'three';
import type { StepTurnData } from '../turn/table.ts';
import type { Layers, RootMotion } from './extract.ts';

const D2R = Math.PI / 180;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (k: number) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const frac = (p: number) => p - Math.floor(p);

/** The stride lock's numbers: the authoring pipeline's cast.json defaults with the companion's own, as the authoring pipeline merges them. */
export interface LockCfg {
  turnInPlaceDeg: number; turnEdge: number; turnRate: number; stepTurn: StepTurnData;
  fadeIn: number; startHold: number; fadeOut: number; stopEase: number; stopMinRate: number; stopLead: number;
  gaitFade: number; runMinDist: number; walkBeforeRun: number; steerGain: number; maxCurvature: number; reTurnDeg: number;
  changeAgree: number; gaits: Record<string, { rate: number }>; footLock: { swing: { lowBelowMm: number } };
  /** How far past its point a braked stop moment may land, held at the point (metres, node-local; 0: never past). */
  brakeOver?: number;
}

export type Role = 'walk' | 'run' | 'turnLeft' | 'turnRight';
export type Align = Record<string, { shift: number; agree: number }>;
/** x, z in the actor's units; stop in the authoring pipeline's metres (node-local). */
interface LockGoal { x: number; z: number; gait: 'walk' | 'run'; stop: number; brake?: boolean; then?: () => void }
/** The turn in hand: a stepped turn has `total` and `done` (radians); `tidy` counts the last feet home. */
interface LockTurn { role: 'turnLeft' | 'turnRight'; phi: number; s: number; total?: number; done?: number; tidy?: number }

/** What the lock needs of the body: its actor, its base action, and the node's scale in its parent. */
interface LockKit {
  readonly actor: { x: number; z: number; yaw: number; speed: number; turn: number };
  base(): THREE.AnimationAction | null;
  unit(): number;
}

export class StrideLock {
  active = false;
  /** What a stepped turn goes round, node-local [x, z]: the origin in Nakama (the authoring pipeline: the middle of the feet). */
  pivot: [number, number] = [0, 0];
  /** The last feet are home (the foot lock's): the stepped turn's tidy ends early once they are. */
  feetHome: (() => boolean) | null = null;
  x = 0; z = 0; yaw = 0;
  st: 'idle' | 'turn' | 'start' | 'move' | 'stop' = 'idle';
  g: 'walk' | 'run' = 'walk';
  lin = 0; wg = 0; phi = 0; to: 'walk' | 'run' | null = null; u = 0; shift = 0;
  turn: LockTurn | null = null;
  goal: LockGoal | null = null;
  frozen = false; arriving = false; tMove = 0; speed = 0; yawRate = 0;

  constructor(readonly C: LockKit, readonly RM: Record<Role, RootMotion>, readonly align: Align, readonly layers: Layers, readonly cfg: LockCfg) {}

  reset(x: number, z: number, yaw: number): void {
    Object.assign(this, { x, z, yaw, st: 'idle', g: 'walk', lin: 0, wg: 0, phi: 0, to: null, u: 0, shift: 0, turn: null, goal: null, frozen: false, arriving: false, tMove: 0, speed: 0, yawRate: 0 });
  }
  take(): void { const a = this.C.actor; this.reset(a.x, a.z, a.yaw); this.active = true; this.write(); }
  release(): void { for (const a of this.layers.all.values()) a.setEffectiveWeight(0); this.C.base()?.setEffectiveWeight(1); this.active = false; }
  moveTo(goal: Partial<LockGoal> & { x: number; z: number }): void { this.goal = { gait: 'walk', stop: 0.1, ...goal }; }
  halt(): void { this.goal = null; }
  /** Contact i by the gait's own table: how far through its swing it is (0..1), or -1 when it is planted or no gait is fully in play. */
  swing(i: number): number {
    if ((this.st !== 'move' && this.st !== 'stop') || this.frozen || this.wg < 0.99) return -1;
    const at = (role: Role, shift: number) => { const R = this.RM[role]; return R.swing[i]![Math.min(R.N - 1, Math.floor(frac(this.phi + shift) * R.N))]!; }, low = this.cfg.footLock.swing.lowBelowMm / 1000;
    if (this.to) {
      // Two gaits whose footfalls do not line up cannot be blended in step: through such a change every foot they disagree on is lifted
      if (this.align[`${this.g}>${this.to}`]!.agree >= this.cfg.changeAgree) return -1;
      return at(this.g, 0) < 0 && at(this.to, this.shift) < 0 ? -1 : clamp(this.u, 0.001, 0.999);
    }
    return this.RM[this.g].rise[i]! < low ? at(this.g, 0) : -1; // only a joint the clip barely lifts is judged by the table; the rest by their height
  }
  arrive(): void { const g = this.goal; this.goal = null; g?.then?.(); }
  rate(g: string): number { return this.cfg.gaits[g]?.rate ?? 1; }

  /** The gait's phase goes on by dt; returns the body's move for it (the authoring pipeline's metres). Two gaits in a change share one phase and one beat. */
  advance(dt: number, scale = 1): [number, number, number] {
    const A = this.RM[this.g], B = this.to && this.RM[this.to];
    let f = this.rate(this.g) / A.dur; if (B) f += (this.rate(this.to!) / B.dur - f) * this.u;
    return this.span(this.phi, (this.phi += f * dt * scale));
  }
  span(p0: number, p1: number): [number, number, number] {
    const d = this.RM[this.g].delta(p0, p1);
    if (this.to) { const e = this.RM[this.to].delta(p0 + this.shift, p1 + this.shift); d[0] += (e[0] - d[0]) * this.u; d[1] += (e[1] - d[1]) * this.u; }
    return d;
  }

  update(dt: number): void {
    if (!this.active || !dt) return;
    const c = this.cfg, g = this.goal, k = this.C.unit(); let mx = 0, mz = 0, dyaw = 0;
    const dxw = g ? g.x - this.x : 0, dzw = g ? g.z - this.z : 0, dist = Math.hypot(dxw, dzw) / k, err = g ? wrap(Math.atan2(dxw, dzw) - this.yaw) : 0;

    if (this.st === 'idle' && g) {
      if (dist <= g.stop + c.stopLead) this.arrive();
      else if (Math.abs(err) > c.turnInPlaceDeg * D2R) { // well off the nose: turn on the spot
        const role = err > 0 ? 'turnLeft' : 'turnRight', full = Math.abs(this.RM[role].turn), T = c.stepTurn;
        this.turn = full < T.clipBelowDeg * D2R ? { role, phi: 0, s: Math.min(1, Math.abs(err) / (T.gestureDeg * D2R)), total: err, done: 0 } : { role, phi: 0, s: Math.min(1, Math.abs(err) / full) };
        this.st = 'turn';
      } else { this.st = 'start'; this.g = 'walk'; this.to = null; this.lin = 0; this.phi = this.RM.walk.starts[0]?.phase ?? 0; }
    } else if (this.st === 'turn') {
      const t = this.turn!, T = this.RM[t.role], p0 = t.phi;
      if (t.total !== undefined) { // the stepped turn
        const P = c.stepTurn, all = Math.abs(t.total), left = all - t.done!;
        if (left > 1e-5) { const d = Math.min(left, P.degPerSecond * D2R * clamp(Math.min(t.done! + 0.02, left + 0.02) / (P.easeDeg * D2R), 0.2, 1) * dt); t.done! += d; t.phi = t.done! / all; dyaw = Math.sign(t.total) * d; }
        else if ((t.tidy = (t.tidy ?? 0) + dt) > P.tidySeconds || (t.tidy > 0.1 && this.feetHome?.())) { this.turn = null; this.st = 'idle'; } // the last feet step home before it walks on
      } else {
        t.phi = Math.min(1, t.phi + (dt * c.turnRate) / T.dur);
        const d = T.delta(p0, t.phi); mx = d[0] * t.s; mz = d[1] * t.s; dyaw = d[2] * t.s;
        if (t.phi >= 1) { this.turn = null; this.st = 'idle'; }
      }
    } else if (this.st === 'start') {
      this.lin = Math.min(1, this.lin + dt / c.fadeIn); this.wg = smooth(this.lin);
      [mx, mz] = this.advance(dt, smooth((this.wg - c.startHold) / (1 - c.startHold)));
      if (this.lin >= 1) { this.st = 'move'; this.tMove = 0; }
    } else if (this.st === 'move') {
      this.tMove += dt;
      const want = g && g.gait === 'run' && dist > c.runMinDist && this.tMove > c.walkBeforeRun ? 'run' : 'walk';
      if (!this.to && want !== this.g) { this.to = want; this.u = 0; this.shift = this.align[`${this.g}>${want}`]!.shift; }
      if (this.to) { this.u += dt / c.gaitFade; if (this.u >= 1) { this.phi += this.shift; this.g = this.to; this.to = null; this.u = 0; } }
      [mx, mz] = this.advance(dt);
      const cap = (c.maxCurvature * Math.max(0, mz)) / dt; // radians a second the feet can take at this speed
      dyaw = clamp(err * c.steerGain, -cap, cap) * dt;
      if (!g || dist <= g.stop + c.stopLead || Math.abs(err) > c.reTurnDeg * D2R) this.st = 'stop';
      else if (this.g === 'walk' && !this.to && this.RM.walk.stops.length) {
        // A stop is made on one of the gait's stop moments, CHOSEN: the moment that leaves the body nearest the spot
        const W = this.RM.walk, at = frac(this.phi), ph = W.stops.map((s) => frac(s.phase - at + 1)).sort((x, y) => x - y), gap = ph.length > 1 ? ph[1]! - ph[0]! : 1;
        const toNext = W.delta(this.phi, this.phi + ph[0]!)[1], beyond = W.delta(this.phi + ph[0]!, this.phi + ph[0]! + gap)[1];
        // braked (card C2b, ruling a): the stop before the spot, never one past it; else the authoring pipeline's nearest
        if (g.brake ? dist - g.stop + (c.brakeOver ?? 0) < toNext + beyond : dist - g.stop <= toNext + beyond / 2) { this.st = 'stop'; this.arriving = true; }
      }
    } else if (this.st === 'stop') {
      if (this.to) { this.u += dt / c.gaitFade; if (this.u >= 1) { this.phi += this.shift; this.g = this.to; this.to = null; this.u = 0; } [mx, mz] = this.advance(dt); }
      else if (!this.frozen) {
        const G = this.RM[this.g], at = frac(this.phi), f = this.rate(this.g) / G.dur;
        let left = 1; for (const s of G.stops) left = Math.min(left, frac(s.phase - at + 1));
        const kk = clamp(left / c.stopEase, c.stopMinRate, 1);
        if (!G.stops.length || f * dt * kk >= left) { [mx, mz] = this.span(this.phi, (this.phi += G.stops.length ? left : 0)); this.frozen = true; }
        else [mx, mz] = this.advance(dt, kk);
      } else {
        this.lin = Math.max(0, this.lin - dt / c.fadeOut); this.wg = smooth(this.lin);
        if (this.lin <= 0) { this.st = 'idle'; this.frozen = false; if (this.arriving) { this.arriving = false; if (this.goal) this.arrive(); } }
      }
    }

    mx *= this.wg || (this.st === 'turn' ? 1 : 0); mz *= this.wg || (this.st === 'turn' ? 1 : 0);
    const s = Math.sin(this.yaw), co = Math.cos(this.yaw);
    if (g?.brake && mz > 0) { const left = (dxw * s + dzw * co) / k; if (left >= 0 && mz > left) { mx *= left / mz; mz = left; } } // ruling (a): never past the point
    this.x += (mx * co + mz * s) * k; this.z += (-mx * s + mz * co) * k; this.yaw = wrap(this.yaw + dyaw);
    if (this.turn?.total !== undefined && dyaw) { // a stepped turn goes round `pivot` (Nakama: the origin, so nothing moves here)
      const [px, pz] = this.pivot, s2 = Math.sin(this.yaw), c2 = Math.cos(this.yaw);
      this.x += (px * co + pz * s - (px * c2 + pz * s2)) * k; this.z += (-px * s + pz * co - (-px * s2 + pz * c2)) * k;
    }
    this.speed = (Math.hypot(mx, mz) * k) / dt; this.yawRate = dyaw / dt;
    this.write();
  }

  /** The pose's layers and the body's actor, set by hand for this frame. */
  write(): void {
    const { RM, layers, cfg } = this, t = this.turn, W = new Map<string, [number, number]>(); let wt = 0;
    const put = (role: Role, w: number, phase: number, loop: boolean) => { const R = RM[role]; W.set(R.name, [w, loop ? frac(phase) * R.dur : Math.min(phase * R.dur, R.dur - 1e-4)]); };
    if (t) put(t.role, (wt = t.s * smooth(Math.min(t.phi, 1 - t.phi) / cfg.turnEdge)), t.phi, false);
    else { put(this.g, this.wg * (1 - this.u), this.phi, true); if (this.to) put(this.to, this.wg * this.u, this.phi + this.shift, true); }
    for (const [name, a] of layers.all) { const w = W.get(name); a.setEffectiveWeight(w ? w[0] : 0); if (w) a.time = w[1]; }
    this.C.base()?.setEffectiveWeight(1 - (t ? wt : this.wg));
    const a = this.C.actor; a.x = this.x; a.z = this.z; a.yaw = this.yaw; a.speed = this.speed; a.turn = 0;
  }

  tag(): string {
    if (this.st === 'idle') return 'idle';
    if (this.st === 'turn') return 'turn in place';
    if (this.st === 'start' || this.st === 'stop') return this.st;
    if (this.to) return 'gait change';
    return this.g + (Math.abs(this.yawRate) > 0.12 ? ' turning' : ' straight');
  }
}
