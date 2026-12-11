/**
 * Energy on a v2 body (port S6a): what the companion does by itself, by the energy in force.
 *
 * A manifest with a `moods` block (the authoring pipeline's mood pools, its `moods.js`): each Nakama energy names a pool
 * (`moods.energy`, keyed Idle / Calm / Lively / Hyper), and the pool becomes the tour, as the authoring pipeline's Mood buttons do
 * (companion.js 151: `man.cycle.tour = moodSteps(man, name)`). `moodSteps` is the authoring pipeline's, line for line.
 *
 * A manifest without one (the fox today) has no rule from the authoring pipeline. Nakama's own, until the fox carries a `moods` block:
 * Lively is the authored day (the authoring pipeline's "A day"); Calm and Hyper are the same day with every loop's stay scaled
 * (ENERGY_STAY_SCALE), so the cadence changes and nothing else; Idle is a resting day from the manifest's own cycle
 * (its idle loop, its rest loops, its sleep loop).
 *
 * A manifest whose clips carry the base set's labels (every shipped companion since swap part 2) is drawn by the base
 * set's rule instead (baseSet.ts): its sets, the mix, the paces. The range narrows every path: under Ground no lifted
 * clip is picked (a pool's lifted picks are dropped; with nothing left the pool plays as it is).
 */
import type { CompanionManifest, ManifestClip } from '@nakama/contracts/companion';
import type { CompanionEnergy, CompanionRange } from '@nakama/contracts/avatar';
import { baseSetTour, isLabelled } from './baseSet.ts';

/** A tour step: [clip, seconds to stay (0: a one-shot), turn in degrees a second]. */
export type TourStep = CompanionManifest['cycle']['tour'][number];

export interface MoodPool { pause?: number | [number, number]; picks: Array<[string, number, (number | [number, number])?, number?]> }
export interface Moods { noRepeat?: number; sticky?: number; energy: Partial<Record<string, string>>; pools: Record<string, MoodPool> }

/** How many steps a mood's tour holds before it starts again (the authoring pipeline's default `count`). */
const MOOD_STEPS = 300;
/** A day without mood pools: each loop's stay times this, by energy (Lively is the authored day). */
export const ENERGY_STAY_SCALE: Readonly<Record<Exclude<CompanionEnergy, 'idle'>, number>> = { calm: 1.5, lively: 1, hyper: 0.6 };
/** The resting day without mood pools (Idle): seconds in the idle loop, in each rest loop, and asleep. */
export const IDLE_DAY_S = { idle: 3, rest: 8, sleep: 40 } as const;

/** The manifest's `moods` block, when it is one the authoring pipeline's rule can read (null otherwise). */
export function readMoods(man: CompanionManifest): Moods | null {
  const m = (man as { moods?: unknown }).moods as Partial<Moods> | undefined;
  if (!m || typeof m !== 'object' || !m.pools || typeof m.pools !== 'object' || !m.energy || typeof m.energy !== 'object') return null;
  const names = new Set(man.clips.map((c) => c.name));
  for (const p of Object.values(m.pools)) if (!p || !Array.isArray(p.picks) || !p.picks.every((k) => Array.isArray(k) && names.has(k[0]) && typeof k[1] === 'number')) return null;
  return m as Moods;
}

/** The pool an energy names (`moods.energy`, keyed by the energy's capitalised name), or null. */
export function poolFor(moods: Moods, energy: CompanionEnergy): string | null {
  const name = moods.energy[energy[0]!.toUpperCase() + energy.slice(1)];
  return name && moods.pools[name] ? name : null;
}

/** The authoring pipeline's moodSteps (moods.js), ported line for line: a mood pool as tour steps. */
export function moodSteps(man: CompanionManifest, moods: Moods, mood: string, count = MOOD_STEPS, rnd: () => number = Math.random): TourStep[] {
  const M = moods, pool = M.pools[mood];
  if (!pool) throw new Error('no such mood: ' + mood);
  const card = Object.fromEntries(man.clips.map((c) => [c.name, c])) as Record<string, ManifestClip & { lift?: unknown }>;
  const inAir = (n: string) => !!card[n]?.lift, between = (r: number | [number, number]) => (Array.isArray(r) ? r[0] + (r[1] - r[0]) * rnd() : r);
  const steps: TourStep[] = [], recent: string[] = [];
  let air = false;
  for (let i = 0; i < count; i++) {
    const open = pool.picks.filter((p) => !recent.includes(p[0])), w = open.map((p) => p[1] * (inAir(p[0]) === air ? M.sticky || 1 : 1));
    let x = rnd() * w.reduce((a, b) => a + b, 0), k = 0;
    while (k < open.length - 1 && x >= w[k]!) x -= w[k++]!;
    const [name, , stay, turn] = open[k]!, c = card[name]!;
    recent.push(name);
    if (recent.length > (M.noRepeat || 0)) recent.shift();
    if (c.loop) steps.push([name, between(stay ?? [2, 4]), turn ? turn * (rnd() < 0.5 ? -1 : 1) : 0]);
    else { steps.push([name, 0]); steps.push([c.to!, between(pool.pause ?? 1)]); }
    air = inAir(c.loop ? name : c.to!);
  }
  return steps;
}

/** A pool's picks under the range: under Ground, none that is lifted or lands lifted (null: nothing would be left). */
export function rangedPool(man: CompanionManifest, pool: MoodPool, range: CompanionRange): MoodPool | null {
  if (range !== 'ground') return pool;
  const card = new Map(man.clips.map((c) => [c.name, c as ManifestClip & { lift?: unknown }]));
  const lifted = (n: string) => { const c = card.get(n); return !!c?.lift || (!!c && !c.loop && !!c.to && !!card.get(c.to)?.lift); };
  const picks = pool.picks.filter((k) => !lifted(k[0]));
  return picks.length ? { ...pool, picks } : null;
}

/**
 * The day this energy plays under a range: the base set's draw for a labelled companion, else the mood pool's tour, or
 * (no pools) the authored day at this energy's cadence.
 */
export function energyTour(man: CompanionManifest, energy: CompanionEnergy, rnd: () => number, range: CompanionRange = 'everywhere'): TourStep[] {
  if (isLabelled(man)) return baseSetTour(man, energy, range, rnd);
  const moods = readMoods(man), pool = moods && poolFor(moods, energy);
  if (moods && pool) {
    const ranged = rangedPool(man, moods.pools[pool]!, range) ?? moods.pools[pool]!;
    return moodSteps(man, { ...moods, pools: { ...moods.pools, [pool]: ranged } }, pool, MOOD_STEPS, rnd);
  }
  const day = man.cycle.tour, loop = (n: string) => man.clips.find((c) => c.name === n)?.loop ?? false;
  if (energy === 'idle') {
    const c = man.cycle;
    const out: TourStep[] = [[c.idle, IDLE_DAY_S.idle]];
    for (const r of c.rest) if (loop(r)) out.push([r, IDLE_DAY_S.rest]);
    if (c.sleep?.loop && loop(c.sleep.loop)) out.push([c.sleep.loop, IDLE_DAY_S.sleep]);
    return out;
  }
  const k = ENERGY_STAY_SCALE[energy];
  return k === 1 ? day : day.map((s) => (s[1] > 0 ? ([s[0], s[1] * k, ...s.slice(2)] as TourStep) : s));
}
