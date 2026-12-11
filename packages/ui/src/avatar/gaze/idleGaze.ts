/**
 * The idle gaze (part 2, E3; L-F4: no look-at in 30 s, it stares at the camera; C-F9: head re-aims snap): with
 * nothing else to look at, the companion looks at the points of interest around it on its own, at the energy's cadence
 * (calm unhurried, hyper restless), the freshest drawn most, never the same one twice running (with only one other in
 * reach, a second look now and then) and never two in strict turn for long (CH-F5). Every look is eased: the point it
 * looks at travels from rest to the target (smoothstep over `easeSeconds`), is held, travels back, and lets go (null: the gaze rests).
 * Busy (a higher target: a command, being spoken to, the cursor; or travel) lets go at once and draws a new gap: the
 * gaze solver's own follow eases the head from there. Pure: no three.js; the stage gives it the interests and the rest
 * point (gazeTargets.ts is the priority; this is its lowest rung, below `none`).
 */
import type { Point } from './gazeTargets.ts';

type IdleEnergy = 'calm' | 'lively' | 'hyper';
interface IdleCadence {
  /** The wait between two looks, seconds (each drawn from the range). */
  gapSeconds: [number, number];
  /** How long a look is held once there, seconds. */
  holdSeconds: [number, number];
  /** The ease to the target and back, seconds each. */
  easeSeconds: number;
}

/**
 * Each energy's cadence. Calm: a look every 6–11 s with its ease and hold (about three in a 30 s clip); Lively: about
 * five; Hyper: about eight, quick and short. Engine defaults until the species card carries them (an ask for phase D).
 */
export const IDLE_GAZE: Readonly<Record<IdleEnergy, Readonly<IdleCadence>>> = Object.freeze({
  calm: Object.freeze({ gapSeconds: [4, 8], holdSeconds: [1.6, 3.2], easeSeconds: 0.6 }) as IdleCadence,
  lively: Object.freeze({ gapSeconds: [2.5, 5], holdSeconds: [1.2, 2.4], easeSeconds: 0.45 }) as IdleCadence,
  hyper: Object.freeze({ gapSeconds: [1.2, 3], holdSeconds: [0.7, 1.4], easeSeconds: 0.35 }) as IdleCadence,
});

/** Something to look at, around the anchor (model units). */
export interface Interest { id: string; at: Point }
interface IdleLook {
  /** The point to look at now (eased), or null: no idle look (the gaze rests). */
  at: Point | null;
  /** What it looks at (null: nothing). */
  id: string | null;
  /** A new look started this update. */
  picked: boolean;
  /** The look is travelling (easing in or out): the frames should be drawn. */
  moving: boolean;
}

/**
 * The pick's weight by a target's age, in looks since it was last looked at (index 2: the look before last; the last
 * index: four or more looks ago, or never). Gently tilted toward what it has not looked at for a while (CH-F5), and
 * kept flat on purpose: a steep tilt makes the oldest win nearly every pick, and with three in reach that IS a fixed
 * order (Calm r4 N7: 0.4 against 1.6 stepped ball → peek_grass → play_patch for 10 looks).
 */
const AGE_WEIGHT = [0, 0, 0.8, 1, 1.2] as const;
/** Two targets that have strictly taken turns this many looks: the one before last is left out (or, with only those two in reach, the last is looked at again). */
const MAX_TURNS = 4;
/** Three targets that have stepped through in one fixed order (A B C A B) this many looks: the next in that order is left out. */
const MAX_CYCLE = 5;
/** With one other in reach: a second look at the last one weighs this much per look the two have taken turns. */
const REPEAT_PER_TURN = 0.4;
/** The looks remembered for the pick. */
const SEEN_KEPT = 8;

type Phase = 'rest' | 'in' | 'hold' | 'out';
const smoothstep = (u: number) => { const k = Math.min(1, Math.max(0, u)); return k * k * (3 - 2 * k); };
const lerp = (a: Point, b: Point, k: number): Point => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k });

export class IdleGaze {
  private energy: IdleEnergy = 'calm';
  private phase: Phase = 'rest';
  private left: number;
  private t = 0;
  private id: string | null = null;
  private last: string | null = null;
  /** The last looks, oldest first (the pick's recency). */
  private readonly seen: string[] = [];
  /** Where the look set out from (in), or where it was when it turned back (out). */
  private from: Point | null = null;
  private now: Point | null = null;

  constructor(private readonly random: () => number = Math.random) { this.left = this.draw(IDLE_GAZE.calm.gapSeconds); }

  /** The streamer's energy: the cadence of the next looks (a wait under way is drawn again in the new one). */
  setEnergy(e: IdleEnergy): void {
    if (e === this.energy) return;
    this.energy = e;
    if (this.phase === 'rest') this.left = this.draw(IDLE_GAZE[e].gapSeconds);
  }

  /**
   * One update. `interests`: what it may look at now (in reach); `rest`: where it looks at rest (straight ahead);
   * `busy`: a higher target or travel has the gaze.
   */
  update(dt: number, interests: readonly Interest[], rest: Point, busy: boolean): IdleLook {
    const c = IDLE_GAZE[this.energy];
    if (busy) {
      if (this.phase !== 'rest') this.letGo(c);
      return { at: null, id: null, picked: false, moving: false };
    }
    let picked = false;
    if (this.phase === 'rest') {
      this.left -= dt;
      if (this.left > 0) return { at: null, id: null, picked: false, moving: false };
      const choice = this.pick(interests);
      if (!choice) { this.left = this.draw(c.gapSeconds); return { at: null, id: null, picked: false, moving: false }; }
      this.id = this.last = choice.id;
      this.seen.push(choice.id);
      if (this.seen.length > SEEN_KEPT) this.seen.shift();
      this.phase = 'in'; this.t = 0; this.from = rest;
      picked = true;
    } else this.t += dt;
    const target = interests.find((i) => i.id === this.id)?.at ?? null;
    if (!target && (this.phase === 'in' || this.phase === 'hold')) { this.phase = 'out'; this.t = 0; this.from = this.now ?? rest; }
    if (this.phase === 'in' && this.t >= c.easeSeconds) { this.t -= c.easeSeconds; this.phase = 'hold'; this.left = this.draw(c.holdSeconds); }
    if (this.phase === 'hold') {
      this.left -= picked ? 0 : dt;
      if (this.left <= 0) { this.phase = 'out'; this.t = -this.left; this.from = target; }
    }
    if (this.phase === 'out' && this.t >= c.easeSeconds) { this.letGo(c); return { at: null, id: null, picked: false, moving: false }; }
    this.now = this.phase === 'in' ? lerp(this.from!, target!, smoothstep(this.t / c.easeSeconds))
      : this.phase === 'hold' ? target
      : lerp(this.from!, rest, smoothstep(this.t / c.easeSeconds));
    return { at: this.now, id: this.id, picked, moving: this.phase !== 'hold' };
  }

  /**
   * The next thing to look at (CH-F5: the chain film's gaze swung play_patch ↔ ball strictly for 12 looks). Weighted by
   * how long since each was looked at (`AGE_WEIGHT`), never the last one with two or more others to choose from, and the
   * one before last left out once two have taken turns `MAX_TURNS` times, and the next of three left out once they have
   * stepped through in one fixed order for `MAX_CYCLE` looks. With only one other in reach, a second look
   * at the same one now and then (likelier the longer the two have taken turns; never a third): two never strictly
   * alternate for long. Null: nothing in reach.
   */
  private pick(interests: readonly Interest[]): Interest | null {
    if (!interests.length) return null;
    const age = (id: string) => { const i = this.seen.lastIndexOf(id); return i < 0 ? Infinity : this.seen.length - i; };
    const turns = this.turns(), cycle = this.cycle();
    const others = interests.filter((i) => i.id !== this.last);
    const weighted = interests.map((i) => {
      const a = age(i.id);
      if (a === 1) {
        // The last one: with two or more others, never; with one other, a second look now and then, never a third.
        if (others.length !== 1 || this.seen.at(-2) === i.id) return { i, w: 0 };
        return { i, w: turns >= MAX_TURNS ? Infinity : REPEAT_PER_TURN * Math.max(0, turns - 1) };
      }
      if (a === 2 && others.length >= 2 && turns >= MAX_TURNS) return { i, w: 0 };
      // The next in a running three-step order (A B C A B → C): left out once the order has run MAX_CYCLE looks (N7).
      if (a === 3 && others.length >= 2 && cycle >= MAX_CYCLE) return { i, w: 0 };
      return { i, w: AGE_WEIGHT[Math.min(a, AGE_WEIGHT.length - 1)]! };
    }).filter((x) => x.w > 0);
    if (!weighted.length) return null;
    const forced = weighted.find((x) => x.w === Infinity);
    if (forced) return forced.i;
    let roll = this.random() * weighted.reduce((s, x) => s + x.w, 0);
    for (const x of weighted) { roll -= x.w; if (roll < 0) return x.i; }
    return weighted.at(-1)!.i;
  }

  /** How many looks the last two targets have strictly taken turns (A B A B: 4); 1 or 2 when they have not. */
  private turns(): number {
    const s = this.seen;
    let n = Math.min(s.length, 2);
    for (let i = s.length - 1; i >= 2 && s[i] === s[i - 2] && s[i] !== s[i - 1]; i--) n++;
    return n;
  }

/** How many looks the last three targets have stepped through in one fixed order (A B C A B C: 6); 0 when the last three are not three different ones. */
  private cycle(): number {
    const s = this.seen, n = s.length;
    const distinct = (i: number) => s[i] !== s[i - 1] && s[i] !== s[i - 2] && s[i - 1] !== s[i - 2];
    if (n < 3 || !distinct(n - 1)) return 0;
    let run = 3;
    for (let i = n - 1; i >= 3 && s[i] === s[i - 3] && distinct(i - 1); i--) run++;
    return run;
  }

  private letGo(c: IdleCadence): void {
    this.phase = 'rest'; this.id = null; this.from = null; this.now = null; this.t = 0;
    this.left = this.draw(c.gapSeconds);
  }

  private draw([lo, hi]: [number, number]): number { return lo + (hi - lo) * this.random(); }
}
