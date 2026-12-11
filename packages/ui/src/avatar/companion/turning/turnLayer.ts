/**
 * The procedural turn layer's core: from how the engine moves the companion (its
 * placement each frame), the angles an additive layer adds on top of whatever clip plays, on the ground and in the air.
 * Pure maths, no three.js: turnRig.ts puts the angles on the bones the data names.
 *
 * - lean / bank: the centripetal acceleration v x omega. In the air it banks at the coordinated-turn angle
 *   atan(gain v omega / g), held to the air feel's cap, and only with an air feel (round 9 B1b: without `air` the air body is
 *   measured unleaned, so an air turn does not roll); on the ground it leans a fraction of that. Positive = toward the
 *   turn's centre.
 * - pitch (air only): nose up with the climb rate, down with the dive.
 * - head: yaws toward the heading the body will have `head.leadSeconds` from now (the core knows its planned turn).
 * - spine: the chest leads the hips by the angle turned in `spine.leadSeconds`.
 * - tail: trails by the angle turned in `tail.trailSeconds`, through a spring and damper (it swings out and settles).
 * Every channel is clamped, then eased (lean, pitch, head, spine: a critically damped follow of `easeSeconds`; the
 * tail: its spring). Straight level travel, and standing still, give exactly zero.
 *
 * Round 6 (turnFeel.ts, each part only when its data is there): `air` banks a hover turn by its turn rate (eased out
 * over `bankOutSeconds`), pitches a translating hover forward and recovers it nose up while it brakes; `energies`
 * swaps the spine and tail numbers per energy (`setEnergy`), and `spine.settleSeconds` lets the hips catch the chest
 * later; `wingTips` trail on the tail's spring, capped. With `air`, straight level HOVER translation pitches forward.
 */
import type { TurningSpec } from '../behaviour.ts';
import type { MotionEnergy } from '../../director/directorSpec.ts';
import { AirAxis, RollPhase, airFor, type AirProfile, type AirSpec } from './airAxes.ts';
import { turningFor } from './turnFeel.ts';
import { smooth } from '../tracks.ts';
import { turnBetween } from '../tracks.ts';

const DEG = Math.PI / 180;
const G_METRES = 9.81;
const SUB = 1 / 240;
/** Radians (0.00006 deg) within which an eased channel lands exactly on its target: invisible, and straight is exactly 0. */
const SETTLE = 1e-6;

/** One frame of the companion's motion, as the core places it. */
export interface TurnSample {
  dt: number;
  x: number;
  z: number;
  /** The engine's altitude offset (the clip's own lift is not in it). */
  y: number;
  heading: number;
  /** The heading the core plans to have `head.leadSeconds` from now. */
  headingAhead: number;
  airborne: boolean;
  /** The cruise clip plays (it carries its own forward pose: no hover pitch bias). */
  cruise?: boolean;
}

/** The layer's angles now, radians: roll toward the turn's centre, pitch nose up, yaws toward growing heading. */
export interface TurnPose { roll: number; pitch: number; headYaw: number; spineYaw: number; tailYaw: number; /** The folded wing tips' trail (rank 3 b). */ wingTipYaw: number; /** 0 on the ground, 1 in the air, eased. */ air: number }

export const ZERO_POSE: Readonly<TurnPose> = Object.freeze({ roll: 0, pitch: 0, headYaw: 0, spineYaw: 0, tailYaw: 0, wingTipYaw: 0, air: 0 });
/** Seconds over which the ground speed is smoothed before its rate of change is read as braking. */
const SPEED_SMOOTH_S = 0.12;

/** Clamped to [-max, max]; never -0 (straight is exactly +0). */
const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v)) + 0;
/** b − a, exactly 0 when they are equal; the short way round only when it wraps. */
const angleStep = (a: number, b: number) => { const d = b - a; return Math.abs(d) > Math.PI ? turnBetween(a, b) : d; };

interface Follow { v: number; d: number }

/** Critically damped follow toward `target` over `smooth` seconds (no overshoot); lands on it exactly once close. */
function follow(s: Follow, target: number, smooth: number, dt: number): void {
  const w = 2 / smooth, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = s.v - target, temp = (s.d + w * change) * dt;
  s.d = (s.d - w * temp) * e;
  s.v = target + (change + temp) * e;
  if (Math.abs(s.v - target) < SETTLE && Math.abs(s.d) < SETTLE * 10) { s.v = target; s.d = 0; }
}

export class TurnLayer {
  private prev: TurnSample | null = null;
  private readonly roll: Follow = { v: 0, d: 0 };
  private readonly pitch: Follow = { v: 0, d: 0 };
  private readonly head: Follow = { v: 0, d: 0 };
  private readonly spine: Follow = { v: 0, d: 0 };
  private readonly air: Follow = { v: 0, d: 0 };
  private readonly tail: Follow = { v: 0, d: 0 };
  private readonly speed: Follow = { v: 0, d: 0 };
  /** The numbers in force: the base, or the base with the energy's spine and tail merged over it. */
  private spec: TurningSpec;
  private pose: TurnPose = { ...ZERO_POSE };
  private profile: AirProfile | null = null;
  private limited: { roll: AirAxis; pitch: AirAxis } | null = null;
  private command: RollPhase | null = null;
  private rollCompleted = false;
  private energy: MotionEnergy | null = null;
  private energySet = false;
  private testCapability = false;
  /** What the last frame measured: ground speed, turn rate, climb rate (units/s, rad/s). */
  measured = { v: 0, omega: 0, vy: 0 };

  /** @param g gravity in model units per second squared (9.81 / metres per unit). */
  constructor(private readonly base: TurningSpec, private readonly g: number, private readonly airSpec?: AirSpec) {
    this.spec = base;
    this.setEnergy(null);
  }

  /** The streamer's energy: its spine and tail numbers (`turning.energies`) from now; null or absent: the base. */
  setEnergy(energy: MotionEnergy | null, testCapability = false): boolean {
    // The machine must defer switches until its reserved roll and recovery finish (J1b).
    if (this.command) return false;
    if (this.energySet && energy === this.energy && testCapability === this.testCapability) return true;
    if (this.limited && (Math.abs(this.limited.roll.velocity) > SETTLE || Math.abs(this.limited.pitch.velocity) > SETTLE)) return false;
    const profile = airFor(this.airSpec, energy, testCapability);
    if (energy === 'jet' && (!profile || !this.base.air || !this.base.layer)) return false;
    const spec = turningFor(this.base, energy, testCapability);
    if (profile) {
      const bank = (spec.air?.maxTurnBankDeg ?? 0) * DEG;
      if (Math.abs(this.pose.roll) > bank || this.pose.pitch > profile.pitch.maxClimbDeg * DEG || this.pose.pitch < -profile.pitch.maxDiveDeg * DEG) return false;
      this.limited = {
        roll: new AirAxis(profile.roll, [-bank, bank], this.pose.roll),
        pitch: new AirAxis(profile.pitch, [-profile.pitch.maxDiveDeg * DEG, profile.pitch.maxClimbDeg * DEG], this.pose.pitch),
      };
    } else {
      // No snap back to a legacy profile whose envelope does not yet contain the attitude.
      if (this.profile && (Math.abs(this.pose.roll) > (spec.air?.maxTurnBankDeg ?? 0) * DEG || Math.abs(this.pose.pitch) > spec.pitch.maxDeg * DEG)) return false;
      this.limited = null;
    }
    if (this.profile) {
      this.roll.v = this.pose.roll; this.roll.d = 0;
      this.pitch.v = this.pose.pitch; this.pitch.d = 0;
    }
    this.spec = spec; this.profile = profile; this.energy = energy;
    this.energySet = true; this.testCapability = testCapability;
    return true;
  }

  /** Internal phase admission only: the J1b machine must reserve heading/path and prove clearance BEFORE calling. */
  beginRoll(direction: 1 | -1): { ok: true } | { ok: false; reason: string } {
    if (this.command) return { ok: false, reason: 'busy' };
    if (direction !== 1 && direction !== -1) return { ok: false, reason: 'direction' };
    if (this.energy !== 'jet' || !this.profile?.rollCommand.enabled || !this.spec.air || !this.spec.layer) return { ok: false, reason: 'disabled' };
    if (!this.prev?.airborne) return { ok: false, reason: 'ground' };
    if (Math.abs(this.pose.roll) > SETTLE || Math.abs(this.limited?.roll.velocity ?? 0) > SETTLE || Math.abs(this.measured.omega) > SETTLE) return { ok: false, reason: 'entry not straight and settled' };
    this.command = new RollPhase(direction, this.profile.roll);
    return { ok: true };
  }

  /** Polled by the future command owner, no timer or callback; true exactly once per completed revolution. */
  takeRollCompletion(): boolean { const done = this.rollCompleted; this.rollCompleted = false; return done; }
  get rolling(): boolean { return this.command !== null; }
  /** The numbers in force now. */
  get numbers(): TurningSpec { return this.spec; }

  /** g from the card's scale (metres per model unit). */
  static gravity(metresPerUnit: number): number { return G_METRES / metresPerUnit; }

  /**
   * The next sample's change is not motion the body makes (a turn clip handing its yaw to the heading, the root kept in
   * place): it is taken as the new reference, measured as no motion, and every channel holds.
   */
  skip(): void { this.skipping = true; }
  private skipping = false;
  /** The last sample was taken as a skip: no motion of its own was measured (the follow-through reads no event from it). */
  get skipped(): boolean { return this.lastSkipped; }
  private lastSkipped = false;

  /**
   * Rule R-A: an authored maneuver's clip owns the body attitude. While held, the roll and the
   * pitch targets are 0: the channels ease out at their own rates (never a cut) and come back once released. The head,
   * spine and tail still turn. A commanded roll (J1b's RollPhase) is not this hold.
   */
  holdAttitude(held: boolean): void { this.attitudeHeld = held; }
  get attitudeIsHeld(): boolean { return this.attitudeHeld; }
  private attitudeHeld = false;

  update(s: TurnSample): TurnPose {
    const prev = this.prev;
    if (s.dt <= 0) return this.pose;
    this.prev = s;
    this.lastSkipped = false;
    if (this.skipping && prev) {
      this.skipping = false;
      this.lastSkipped = true;
      this.measured = { v: 0, omega: 0, vy: 0 };
      return this.pose;
    }
    this.skipping = false;
    if (!prev) {
      this.air.v = s.airborne ? 1 : 0;
      return (this.pose = { ...ZERO_POSE, air: this.air.v });
    }
    const t = this.spec, dt = s.dt;
    const v = Math.hypot(s.x - prev.x, s.z - prev.z) / dt;
    const omega = angleStep(prev.heading, s.heading) / dt;
    const vy = (s.y - prev.y) / dt;
    this.measured = { v, omega, vy };
    const bank = v * omega === 0 ? 0 : Math.atan((t.lean.gain * v * omega) / this.g);
    const a = t.air;
    // Round 7 (review item 2): in the air the chest commits on the turn the core PLANS: the rate implied by the heading it will
    // have head.leadSeconds from now, when that leads the measured one. The bank and the chest start in the turn's lead-in
    // (the eased track starts slowly) and, as the planned heading arrives first, ease out after the heading settles.
    // Row 6 (round 8): on the ground too the chest reads the planned pivot, so a facing turn is led by the head, then the
    // chest, before the hips yaw (it was the measured rate: the chest came after the body, the tail before it).
    const planned = (s.airborne ? !!a : true) && t.head.leadSeconds > 0 ? angleStep(s.heading, s.headingAhead) / t.head.leadSeconds : 0;
    const cue = Math.abs(planned) > Math.abs(omega) ? planned : omega;
    // The roll axis in the air needs an air feel (round 9, slice B1b, the ruling). A banked curve has a coordinated
    // bank v x omega, which no air turn had before. The air body is measured leaned to the air feel's cap (airCaps), so the
    // roll is held to that cap. With no air feel the body is measured unleaned, so an air turn does not roll.
    const roll = this.attitudeHeld ? 0 : s.airborne ? (a ? clamp(airBank(bank, cue, a), a.maxTurnBankDeg * DEG) : 0) : clamp(t.lean.groundFraction * bank, t.lean.maxGroundDeg * DEG);
    const v0 = this.speed.v;
    follow(this.speed, v, SPEED_SMOOTH_S, dt);
    const accel = (this.speed.v - v0) / dt;
    const climb = s.airborne && vy !== 0 ? t.pitch.degPerUnitPerSecond * DEG * vy : 0;
    const measuredPitch = climb + (s.airborne && a ? travelPitch(this.speed.v, accel, !!s.cruise, a) : 0);
    const pitch = this.attitudeHeld ? 0 : this.profile && s.airborne
      ? Math.max(-this.profile.pitch.maxDiveDeg * DEG, Math.min(this.profile.pitch.maxClimbDeg * DEG, measuredPitch))
      : clamp(measuredPitch, t.pitch.maxDeg * DEG);
    const head = clamp(angleStep(s.heading, s.headingAhead), t.head.maxDeg * DEG);
    const spine = clamp(cue * t.spine.leadSeconds, t.spine.maxDeg * DEG);
    const tail = clamp(-omega * t.tail.trailSeconds, t.tail.maxDeg * DEG);
    // The bank eases out slower than it came in once the heading settles (rank 1); without `air`, one ease.
    follow(this.roll, roll, a && Math.abs(roll) < Math.abs(this.roll.v) ? a.bankOutSeconds : a?.bankInSeconds ?? t.easeSeconds, dt);
    follow(this.pitch, pitch, a?.pitchSeconds ?? t.easeSeconds, dt);
    follow(this.head, head, t.easeSeconds, dt);
    // The hips catch the chest later (rank 3): the curve releases over spine.settleSeconds.
    follow(this.spine, spine, t.spine.settleSeconds && Math.abs(spine) < Math.abs(this.spine.v) ? t.spine.settleSeconds : t.easeSeconds, dt);
    follow(this.air, s.airborne ? 1 : 0, t.easeSeconds, dt);
    this.spring(tail, dt);
    const w = t.wingTips, wingTipYaw = w ? clamp(w.share * this.tail.v, w.maxDeg * DEG) : 0;
    let appliedRoll = this.roll.v, appliedPitch = this.pitch.v;
    if (this.limited) {
      this.limited.pitch.step(this.pitch.v, dt);
      appliedPitch = this.limited.pitch.angle;
      if (this.command?.done) this.command = null; // remove a completed winding on the frame AFTER its exact endpoint
      if (this.command) {
        if (this.command.step(dt)) this.rollCompleted = true;
        appliedRoll = this.command.angle;
      } else {
        this.limited.roll.step(this.roll.v, dt);
        appliedRoll = this.limited.roll.angle;
      }
    }
    return (this.pose = { roll: appliedRoll, pitch: appliedPitch, headYaw: this.head.v, spineYaw: this.spine.v, tailYaw: this.tail.v, wingTipYaw, air: this.air.v });
  }

  /** The tail: a spring and damper toward its trailing angle, in fixed small steps; clamped; exactly 0 once settled. */
  private spring(target: number, dt: number): void {
    const t = this.spec.tail, k = (2 * Math.PI * t.frequencyHz) ** 2, c = 2 * t.dampingRatio * Math.sqrt(k), max = t.maxDeg * DEG;
    const n = Math.max(1, Math.ceil(dt / SUB)), h = dt / n, s = this.tail;
    for (let i = 0; i < n; i++) {
      s.d += (k * (target - s.v) - c * s.d) * h;
      s.v = clamp(s.v + s.d * h, max);
    }
    if (Math.abs(s.v - target) < SETTLE && Math.abs(s.d) < SETTLE * 10) { s.v = target; s.d = 0; }
  }
}

/** Rank 1: the air bank, the coordinated one or the turn rate's restrained one, whichever is larger; upright under the deadband. */
function airBank(coordinated: number, omega: number, a: NonNullable<TurningSpec['air']>): number {
  const rate = Math.abs(omega) / DEG;
  const turn = rate < a.deadbandDegPerSecond ? 0 : Math.sign(omega) * Math.min(a.maxTurnBankDeg, a.turnBankDegPerDegPerSecond * rate) * DEG;
  return Math.abs(turn) > Math.abs(coordinated) ? turn : coordinated;
}

/**
 * Rank 1: the hover's pitch from its translation (radians, nose up positive): forward (nose down) as the speed builds,
 * eased in over [deadband, full]; nose up while it brakes. The cruise clip carries its own forward pose: no bias there.
 */
function travelPitch(v: number, accel: number, cruise: boolean, a: NonNullable<TurningSpec['air']>): number {
  if (cruise || v < a.deadbandUnitsPerSecond) return 0;
  const u = Math.min(1, (v - a.deadbandUnitsPerSecond) / (a.fullPitchUnitsPerSecond - a.deadbandUnitsPerSecond));
  const brake = accel < 0 ? Math.min(1, -accel / a.brakeUnitsPerSecond2) : 0;
  return (-a.forwardPitchDeg * smooth(u) * (1 - brake) + a.brakePitchDeg * brake) * DEG;
}
