/**
 * The energy "any" (card B3; the Companion Studio's "All"): a real value the body takes, meaning the dragon picks its
 * own energy. It always plays one of the four levels (the life, the holds and the director read that level), and
 * every so often it moves to another one by itself, so the mood is never a loop. A told level, or a Settings energy
 * the streamer changed, ends it. The state line says `any` and names the level it plays now.
 *
 * Pure: no stage, no three.js; time is the dt it is given, the draws the random it is handed.
 */
import { ENERGIES, type CompanionEnergy } from '../../director/directorSpec.ts';

/** The name on the wire, in the registry, and in the state line's energy. */
export const ANY_ENERGY = 'any';

/** What "any" is for, as the registry tells the brain (it names the levels, so the book line reads as an energy). */
export const ANY_ENERGY_WORDS = 'it picks its own energy as it goes, from idle to calm, lively or hyper, and changes it now and then by itself';

/**
 * How long each level plays before the next pick, seconds, before the draw's spread (ANY_SPREAD). A livelier level
 * plays for less: hyper is a burst, idle a long quiet.
 */
export const ANY_DWELL_S: Readonly<Record<CompanionEnergy, number>> = { idle: 120, calm: 80, lively: 50, hyper: 20 };
/** The dwell is drawn between (1 − spread) and (1 + spread) of its level's time. */
export const ANY_SPREAD = 0.4;
/** The chance the next level is a neighbour of this one (one step up or down); else any other level. */
const ANY_NEIGHBOUR = 0.7;

export class EnergyPicker {
  private level: CompanionEnergy | null = null;
  private left = 0;

  constructor(private readonly random: () => number) {}

  /** "any" is in force. */
  get on(): boolean { return this.level !== null; }
  /** The level it plays now (null: "any" is not in force). */
  get playing(): CompanionEnergy | null { return this.level; }
  /** Seconds before the next pick (Infinity when off). */
  get untilNext(): number { return this.level ? this.left : Infinity; }

  /** "any" starts on the level in force: nothing jumps at the word, the first change comes after its dwell. */
  start(from: CompanionEnergy): void {
    this.level = from;
    this.left = this.dwell(from);
  }

  stop(): void { this.level = null; this.left = 0; }

  /** The new level when it picked one this step, else null. */
  update(dt: number): CompanionEnergy | null {
    if (!this.level || !Number.isFinite(dt) || dt <= 0) return null;
    this.left -= dt;
    if (this.left > 0) return null;
    this.level = this.next(this.level);
    this.left = this.dwell(this.level);
    return this.level;
  }

  /** Never the level it plays: a neighbour most times, else any other. */
  private next(from: CompanionEnergy): CompanionEnergy {
    const at = ENERGIES.indexOf(from);
    const near = ENERGIES.filter((_, i) => Math.abs(i - at) === 1);
    const others = ENERGIES.filter((e) => e !== from);
    const pool = this.random() < ANY_NEIGHBOUR ? near : others;
    return pool[Math.min(pool.length - 1, Math.floor(this.random() * pool.length))]!;
  }

  private dwell(level: CompanionEnergy): number {
    return ANY_DWELL_S[level] * (1 - ANY_SPREAD + 2 * ANY_SPREAD * this.random());
  }
}
