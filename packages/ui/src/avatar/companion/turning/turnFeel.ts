/**
 * Round 6 (the review ranks 1 and 3, 2026-10-27): the turn layer's feel as data, on `behaviour.turning`.
 *
 * - `air` (rank 1): the chest announces steering in the air. A hover turn has almost no ground speed, so the coordinated
 *   bank (v x omega) gives it nothing: a restrained bank proportional to the turn rate leans it into the turn, eased out
 *   slower than it came in once the heading settles. Translation pitches the hover forward as it builds (the cruise clip
 *   carries its own forward pose, so the bias is the hover's only) and recovers toward upright, a touch nose up, while it
 *   brakes. Below the deadbands (tiny hover corrections) it stays upright.
 * - `energies` (rank 3): per energy, how late the hips catch the chest (`spine`) and the tail's trail and spring (`tail`):
 *   Calm slower and smaller, Hyper sharper. Merged over the base numbers; an absent energy is the base.
 * - The air axes (round 9, the jet-ready steer): the roll and the pitch are axis STATE in the turn layer, each eased toward
 *   its target at its own rate (`air.bankInSeconds` / `bankOutSeconds`, `air.pitchSeconds`) and clamped to its own cap
 *   (`air.maxTurnBankDeg`; `forwardPitchDeg` nose down, `brakePitchDeg` nose up), and `energies.<e>.air` overrides any of
 *   them per energy. The air body is measured at the widest caps any energy declares (`airCaps`). A commanded roll axis
 *   (a barrel roll) is a third target on the same state, later.
 * - `wingTips` (rank 3 b): the folded wing tips trail on the tail's spring, a share of its angle, capped (about 3 deg) so
 *   the resting wing silhouette holds.
 * Pure: no three.js.
 */
import type { BoneShares, TurningSpec } from '../behaviour.ts';
import { ENERGIES, TEST_ENERGIES, type MotionEnergy } from '../../director/directorSpec.ts';
import type { AirProfile } from './airAxes.ts';

export interface TurnAirSpec {
  /** Round 7: an air turn waits this long before it yaws (its lead-in: the head and the chest commit first), seconds. Absent: 0. */
  leadInSeconds?: number;
  /** Degrees of bank per degree per second of turn rate (hover turns). */
  turnBankDegPerDegPerSecond: number;
  /** The turn bank's cap, degrees (checked against the air body: the banked wings stay inside it). */
  maxTurnBankDeg: number;
  /** The bank's ease back to level once the heading settles, seconds (slower than `easeSeconds` in). */
  bankOutSeconds: number;
  /** Round 9: the bank's ease in toward its target, seconds (the roll axis's rate in). Absent: the layer's `easeSeconds`. */
  bankInSeconds?: number;
  /** Round 9: the pitch axis's ease toward its target, seconds. Absent: the layer's `easeSeconds`. */
  pitchSeconds?: number;
  /** Below this turn rate (deg/s) a hover correction stays upright. */
  deadbandDegPerSecond: number;
  /** Nose down at full translation in the hover, degrees. */
  forwardPitchDeg: number;
  /** The translation speed (units/s) at which the forward pitch is whole. */
  fullPitchUnitsPerSecond: number;
  /** Below this speed (units/s) a drift stays upright. */
  deadbandUnitsPerSecond: number;
  /** Nose up while braking, at full braking, degrees. */
  brakePitchDeg: number;
  /** The deceleration (units/s²) at which the brake pitch is whole. */
  brakeUnitsPerSecond2: number;
}

/** The air axes' numbers an energy may set (round 9): each axis's rate and cap. */
type TurnAirAxes = Partial<Pick<TurnAirSpec, 'turnBankDegPerDegPerSecond' | 'maxTurnBankDeg' | 'bankInSeconds' | 'bankOutSeconds' | 'pitchSeconds' | 'forwardPitchDeg' | 'brakePitchDeg'>>;

export interface TurnEnergySpec {
  spine?: { leadSeconds?: number; maxDeg?: number; settleSeconds?: number };
  /** Round 9: this energy's air axes (rates and caps), merged over `turning.air`. */
  air?: TurnAirAxes;
  tail?: { trailSeconds?: number; frequencyHz?: number; dampingRatio?: number; maxDeg?: number };
}

export interface WingTipSpec {
  /** The share of the tail's trailing angle the wing tips carry (before the cap). */
  share: number;
  /** The cap, degrees (the reference resting wing silhouette: about 3). */
  maxDeg: number;
  bones: BoneShares;
}

const MAX_WING_TIP_DEG = 5;
const MAX_JET_BANK_DEG = 60;

/**
 * Follow-through (the upgrade note's rank 5, 2026-11-02): the head, the tail and the wing tips carry on a little when
 * the body stops dead (a turn ends, a stop lands, a landing completes), then settle. Each region is a damped spring
 * at rest at 0 that an event kicks; the peak is the kick's degrees. Signs are the turn layer's: yaw toward the turn,
 * pitch nose up (a backward-pointing tail's tip DROPS under a positive pitch).
 */
export interface FollowThroughKick { headDeg: number; tailDeg: number; wingTipDeg: number }
export interface FollowThroughSpec {
  /** The settle: the springs' frequency and damping (under 1, so it overshoots once and settles). */
  frequencyHz: number;
  dampingRatio: number;
  /** A channel the playing clip owns (`owns`: head, tail, wings) fades out over this, and back in after. */
  yieldSeconds: number;
  /** A turn of at least `minDegPerSecond` ends when its rate stays under `endDegPerSecond` for `endHoldSeconds`; whole at `fullDegPerSecond`. */
  turnEnd: { minDegPerSecond: number; endDegPerSecond: number; fullDegPerSecond: number; endHoldSeconds: number; yaw: FollowThroughKick };
  /** Travel at `minUnitsPerSecond` or more stops when the speed stays under `endUnitsPerSecond` for `endHoldSeconds`; whole at `fullUnitsPerSecond`. */
  stop: { minUnitsPerSecond: number; endUnitsPerSecond: number; fullUnitsPerSecond: number; endHoldSeconds: number; pitch: FollowThroughKick };
  /** The flight ends on the ground (airborne to grounded). */
  landing: { pitch: FollowThroughKick };
  /** Each region's cap, degrees, per axis (the wing tips' at most MAX_WING_TIP_DEG: the resting silhouette holds). */
  maxDeg: FollowThroughKick;
}

/**
 * The code defaults (no species writes them yet: `behaviour.turning.followThrough` overrides any of them, merged).
 * The settle: 1.6 Hz at 0.45 swings back about 20% once and is still within 0.1 deg after about 1.3 s. A turn ends
 * under the air deadband (8 deg/s) and is whole at the steering's 90 deg/s. A stop is whole at the walk's gait (about
 * 0.24 u/s). The stop dips the head and lifts the tail tip (both nose down); the landing dips the head and drops the
 * tail tip. The wing tips carry the least, inside the resting silhouette.
 */
export const FOLLOW_THROUGH: FollowThroughSpec = freezeDeep({
  frequencyHz: 1.6,
  dampingRatio: 0.45,
  yieldSeconds: 0.2,
  turnEnd: { minDegPerSecond: 30, endDegPerSecond: 8, fullDegPerSecond: 90, endHoldSeconds: 0.05, yaw: { headDeg: 4, tailDeg: 8, wingTipDeg: 1.5 } },
  stop: { minUnitsPerSecond: 0.1, endUnitsPerSecond: 0.02, fullUnitsPerSecond: 0.24, endHoldSeconds: 0.05, pitch: { headDeg: -3, tailDeg: -4, wingTipDeg: -1 } },
  landing: { pitch: { headDeg: -4, tailDeg: 5, wingTipDeg: 1.5 } },
  maxDeg: { headDeg: 8, tailDeg: 12, wingTipDeg: 3 },
});

function freezeDeep<T extends object>(o: T): T { for (const v of Object.values(o)) if (typeof v === 'object' && v) freezeDeep(v); return Object.freeze(o); }

/** The follow-through in force for a turning block: its `followThrough`, when set, merged over the code defaults. */
export function followThroughFor(turning: TurningSpec): FollowThroughSpec {
  // `followThrough` rides the parsed card; TurningSpec (behaviour.ts) names it at its next touch.
  const o = (turning as TurningSpec & { followThrough?: Partial<FollowThroughSpec> }).followThrough;
  if (!o) return FOLLOW_THROUGH;
  const d = FOLLOW_THROUGH;
  return {
    ...d, ...o,
    turnEnd: { ...d.turnEnd, ...o.turnEnd, yaw: { ...d.turnEnd.yaw, ...o.turnEnd?.yaw } },
    stop: { ...d.stop, ...o.stop, pitch: { ...d.stop.pitch, ...o.stop?.pitch } },
    landing: { pitch: { ...d.landing.pitch, ...o.landing?.pitch } },
    maxDeg: { ...d.maxDeg, ...o.maxDeg },
  };
}

const kickOk = (k: unknown, max: number) => k === undefined || (isObj(k) && Object.entries(k).every(([n, v]) => ['headDeg', 'tailDeg', 'wingTipDeg'].includes(n) && fin(v) && Math.abs(v) <= max));

/** Schema check of `turning.followThrough` (every key optional: the code defaults fill the rest). Every error. */
export function validateFollowThrough(f: unknown): string[] {
  if (f === undefined) return [];
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => { if (!ok) errors.push(`behaviour.turning.followThrough.${msg}`); };
  if (!isObj(f)) return ['behaviour.turning.followThrough must be an object'];
  need(optional(f.frequencyHz, (x) => upTo(x, 10)) && optional(f.dampingRatio, (x) => upTo(x, 0.99)) && optional(f.yieldSeconds, (x) => upTo(x, 2)),
    'takes frequencyHz in (0, 10], dampingRatio in (0, 0.99) (it settles with one overshoot) and yieldSeconds in (0, 2]');
  const t = f.turnEnd, s = f.stop, l = f.landing, m = f.maxDeg;
  need(optional(t, (x) => isObj(x) && optional(x.minDegPerSecond, nonNeg) && optional(x.endDegPerSecond, nonNeg) && optional(x.fullDegPerSecond, (y) => upTo(y, 720)) && optional(x.endHoldSeconds, (y) => nonNeg(y) && (y as number) <= 1) && kickOk(x.yaw, 30)),
    'turnEnd takes minDegPerSecond, endDegPerSecond >= 0, fullDegPerSecond in (0, 720], endHoldSeconds in [0, 1] and yaw (headDeg, tailDeg, wingTipDeg up to 30)');
  need(optional(s, (x) => isObj(x) && optional(x.minUnitsPerSecond, nonNeg) && optional(x.endUnitsPerSecond, nonNeg) && optional(x.fullUnitsPerSecond, (y) => upTo(y, 50)) && optional(x.endHoldSeconds, (y) => nonNeg(y) && (y as number) <= 1) && kickOk(x.pitch, 30)),
    'stop takes minUnitsPerSecond, endUnitsPerSecond >= 0, fullUnitsPerSecond in (0, 50], endHoldSeconds in [0, 1] and pitch (headDeg, tailDeg, wingTipDeg up to 30)');
  need(optional(l, (x) => isObj(x) && kickOk(x.pitch, 30)), 'landing takes pitch (headDeg, tailDeg, wingTipDeg up to 30)');
  need(optional(m, (x) => isObj(x) && optional(x.headDeg, (y) => upTo(y, 30)) && optional(x.tailDeg, (y) => upTo(y, 45)) && optional(x.wingTipDeg, (y) => upTo(y, MAX_WING_TIP_DEG))),
    `maxDeg takes headDeg in (0, 30], tailDeg in (0, 45] and wingTipDeg in (0, ${MAX_WING_TIP_DEG}] (the resting wing silhouette holds)`);
  const merged = isObj(t) || isObj(s) ? followThroughFor({ followThrough: f } as unknown as TurningSpec) : null;
  need(!merged || (merged.turnEnd.endDegPerSecond < merged.turnEnd.minDegPerSecond && merged.stop.endUnitsPerSecond < merged.stop.minUnitsPerSecond),
    'an end threshold must sit below its start (turnEnd.endDegPerSecond < minDegPerSecond, stop.endUnitsPerSecond < minUnitsPerSecond)');
  return errors;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nonNeg = (v: unknown) => fin(v) && v >= 0;
const upTo = (v: unknown, max: number) => fin(v) && v > 0 && v <= max;
const optional = (v: unknown, ok: (x: unknown) => boolean) => v === undefined || ok(v);
const shares = (v: unknown) => isObj(v) && Object.values(v).every((s) => fin(s) && s >= 0 && s <= 1);

/** Schema check of `turning.air`, `turning.energies` and `turning.wingTips` (each optional). Every error. */
export function validateTurnFeel(raw: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => { if (!ok) errors.push(`behaviour.turning.${msg}`); };
  const a = raw.air;
  if (a !== undefined) {
    need(isObj(a) && optional(a.bankInSeconds, (x) => upTo(x, 3)) && optional(a.pitchSeconds, (x) => upTo(x, 3)),
      'air takes bankInSeconds and pitchSeconds, when set, in (0, 3]');
    need(isObj(a) && optional(a.leadInSeconds, (x) => upTo(x, 1)) && nonNeg(a.turnBankDegPerDegPerSecond) && upTo(a.maxTurnBankDeg, 30) && upTo(a.bankOutSeconds, 3) && nonNeg(a.deadbandDegPerSecond)
      && nonNeg(a.forwardPitchDeg) && (a.forwardPitchDeg as number) <= 30 && upTo(a.fullPitchUnitsPerSecond, 50) && nonNeg(a.deadbandUnitsPerSecond)
      && (a.deadbandUnitsPerSecond as number) < (a.fullPitchUnitsPerSecond as number) && nonNeg(a.brakePitchDeg) && (a.brakePitchDeg as number) <= 15 && upTo(a.brakeUnitsPerSecond2, 100),
    'air needs leadInSeconds, when set, in (0, 1], turnBankDegPerDegPerSecond >= 0, maxTurnBankDeg in (0, 30], bankOutSeconds in (0, 3], deadbandDegPerSecond >= 0, forwardPitchDeg in [0, 30], fullPitchUnitsPerSecond in (0, 50] above deadbandUnitsPerSecond >= 0, brakePitchDeg in [0, 15], brakeUnitsPerSecond2 in (0, 100]');
  }
  const e = raw.energies;
  if (e !== undefined) {
    need(isObj(e) && Object.keys(e).every((k) => ([...ENERGIES, ...TEST_ENERGIES] as readonly string[]).includes(k)), 'energies keys must be calm, lively, hyper or test-only jet');
    for (const [k, v] of Object.entries(isObj(e) ? e : {})) {
      const s = isObj(v) ? v.spine : undefined, t = isObj(v) ? v.tail : undefined;
      need(isObj(v) && optional(s, (x) => isObj(x) && optional(x.leadSeconds, (y) => nonNeg(y) && (y as number) <= 2) && optional(x.maxDeg, (y) => upTo(y, 90)) && optional(x.settleSeconds, (y) => upTo(y, 2))),
        `energies.${k}.spine takes leadSeconds in [0, 2], maxDeg in (0, 90], settleSeconds in (0, 2]`);
      need(isObj(v) && optional(t, (x) => isObj(x) && optional(x.trailSeconds, (y) => nonNeg(y) && (y as number) <= 2) && optional(x.frequencyHz, (y) => upTo(y, 20))
        && optional(x.dampingRatio, (y) => upTo(y, 4)) && optional(x.maxDeg, (y) => upTo(y, 90))),
        `energies.${k}.tail takes trailSeconds in [0, 2], frequencyHz in (0, 20], dampingRatio in (0, 4], maxDeg in (0, 90]`);
      const x = isObj(v) ? v.air : undefined;
      need(isObj(v) && optional(x, (y) => isObj(y) && Object.keys(y).every((n) => AIR_AXES.includes(n as keyof TurnAirAxes)) && optional(y.turnBankDegPerDegPerSecond, nonNeg)
        && optional(y.maxTurnBankDeg, (z) => upTo(z, k === 'jet' ? MAX_JET_BANK_DEG : 30)) && optional(y.bankInSeconds, (z) => upTo(z, 3)) && optional(y.bankOutSeconds, (z) => upTo(z, 3))
        && optional(y.pitchSeconds, (z) => upTo(z, 3)) && optional(y.forwardPitchDeg, (z) => nonNeg(z) && (z as number) <= 30) && optional(y.brakePitchDeg, (z) => nonNeg(z) && (z as number) <= 15)),
        `energies.${k}.air takes ${AIR_AXES.join(', ')} (base ranges; test-only jet bank up to ${MAX_JET_BANK_DEG} degrees)`);
    }
  }
  const w = raw.wingTips;
  if (w !== undefined) {
    need(isObj(w) && nonNeg(w.share) && (w.share as number) <= 1 && upTo(w.maxDeg, MAX_WING_TIP_DEG) && shares(w.bones),
      `wingTips needs share in [0, 1], maxDeg in (0, ${MAX_WING_TIP_DEG}] (the resting wing silhouette holds) and bones (a map of bone name to a share in [0, 1])`);
  }
  errors.push(...validateFollowThrough(raw.followThrough));
  return errors;
}

/** The turning numbers under an energy: its `spine`, `tail` and air axes merged over the base (null or absent: the base). */
export function turningFor(spec: TurningSpec, energy: MotionEnergy | null, testCapability = false): TurningSpec {
  if (energy === 'jet') {
    if (!testCapability) return spec;
    const inherited = turningFor(spec, 'hyper');
    const jet = spec.energies?.jet;
    return jet ? { ...inherited, spine: { ...inherited.spine, ...jet.spine }, tail: { ...inherited.tail, ...jet.tail }, ...(inherited.air && jet.air ? { air: { ...inherited.air, ...jet.air } } : {}) } : inherited;
  }
  const e = energy ? spec.energies?.[energy] : undefined;
  if (!e) return spec;
  return { ...spec, spine: { ...spec.spine, ...e.spine }, tail: { ...spec.tail, ...e.tail }, ...(spec.air && e.air ? { air: { ...spec.air, ...e.air } } : {}) };
}

/**
 * Round 10b: the most pitch the turn layer draws in the air, either way, degrees: its pitch is the climb's plus the
 * travel's (`air.forwardPitchDeg` / `brakePitchDeg`), clamped to `pitch.maxDeg`, and a climb or a descent alone reaches
 * that clamp. The air body is measured out to it (actor.ts airLeans), not only to the feel's forward and brake pitch: a
 * descent's nose-down drew 0.045 u below the body measured at 6 deg (D3, beside a low rock).
 */
export function airPitchReach(spec: TurningSpec, profile?: AirProfile): number {
  return profile ? Math.max(profile.pitch.maxClimbDeg, profile.pitch.maxDiveDeg) : spec.pitch.maxDeg;
}

/** The air axes an energy may set (TurnAirAxes), by name. */
const AIR_AXES: ReadonlyArray<keyof TurnAirAxes> = ['turnBankDegPerDegPerSecond', 'maxTurnBankDeg', 'bankInSeconds', 'bankOutSeconds', 'pitchSeconds', 'forwardPitchDeg', 'brakePitchDeg'];

/**
 * The air feel at the widest caps the base or any energy declares (round 9): the bank, the forward and the brake pitch.
 * The actor measures the air body leaned to these, so an energy with a wider cap is still inside the measured body.
 */
export function airCaps(spec: TurningSpec): TurnAirSpec | undefined {
  const a = spec.air;
  if (!a) return undefined;
  const all = [a, ...ENERGIES.map((energy) => spec.energies?.[energy]?.air ?? {})];
  const widest = (k: 'maxTurnBankDeg' | 'forwardPitchDeg' | 'brakePitchDeg') => Math.max(...all.map((x) => x[k] ?? 0));
  return { ...a, maxTurnBankDeg: widest('maxTurnBankDeg'), forwardPitchDeg: widest('forwardPitchDeg'), brakePitchDeg: widest('brakePitchDeg') };
}
