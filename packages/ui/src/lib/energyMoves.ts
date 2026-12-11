/**
 * The moves an energy draws on, for the Companion Studio's Movement tab filter (energy and range
 * on top as filters). Never a second copy of the body's rule: an unlabelled companion is read by the engine's own reader
 * and pick (`avatar/companion/v2/moods.ts`: `readMoods`, `poolFor`, `energyTour`, the energy's draw on a v2 body), pinned
 * against `energyTour` itself by energyMoves.test.ts.
 *
 * A companion whose clips carry the base set's `set` labels ([[Four-legged Base Set]]) is read by them, through the
 * engine's own rule (`avatar/companion/v2/baseSet.ts` `labelSets`): an energy takes its own set and
 * every calmer one; `flying` rows only for a body that can fly (`companionCanFly`) and never on the ground; `special`
 * rows and unlabelled clips are offered by name, never by an energy. No copy of the rule lives here.
 */
import type { CompanionEnergy, CompanionRange } from '@nakama/contracts/avatar';
import { companionCanFly } from '@nakama/contracts/companion';
import { readManifest } from '../avatar/companion/package/manifestV2.ts';
import { energyTour, poolFor, rangedPool, readMoods } from '../avatar/companion/v2/moods.ts';
import { LEVEL_SETS, labelSets } from '../avatar/companion/v2/baseSet.ts';

/** The four energies a level stop names, calmest first (the base set's order). */
export const LEVEL_ENERGIES = LEVEL_SETS satisfies readonly CompanionEnergy[];

/** Where a list came from: the clips' `set` labels, the manifest's mood pools, or its authored cycle. */
type EnergyMovesSource = 'labels' | 'moods' | 'cycle';
export interface EnergyMoves { names: ReadonlySet<string>; by: EnergyMovesSource }

type RawClip = { name?: unknown; set?: unknown };
const rawClips = (raw: unknown): RawClip[] | null => {
  const clips = (raw as { clips?: unknown } | null)?.clips;
  return Array.isArray(clips) ? (clips as RawClip[]) : null;
};

/** The list for an energy and range, or null when the file is no companion the engine can read (show every move). */
export function energyMoves(raw: unknown, energy: CompanionEnergy, range: CompanionRange): EnergyMoves | null {
  const clips = rawClips(raw);
  if (!clips) return null;
  if (clips.some((c) => typeof c?.set === 'string')) return labelled(raw, clips, energy, range);
  const man = readManifest(raw).value;
  if (!man) return null;
  const moods = readMoods(man), pool = moods && poolFor(moods, energy);
  const ranged = moods && pool ? rangedPool(man, moods.pools[pool]!, range) ?? moods.pools[pool]! : null;
  if (moods && ranged) {
    // The pool's picks, and the loop each one-shot pick lands on (moodSteps plays the one-shot, then its `to`).
    const card = new Map(man.clips.map((c) => [c.name, c]));
    const names = new Set<string>();
    for (const [name] of ranged.picks) {
      names.add(name);
      const c = card.get(name);
      if (c && !c.loop && c.to) names.add(c.to);
    }
    return { names, by: 'moods' };
  }
  // No pool: the authored day (or Idle's resting day), which draws nothing at random.
  return { names: new Set(energyTour(man, energy, () => 0, range).map(([clip]) => clip)), by: 'cycle' };
}

function labelled(raw: unknown, clips: RawClip[], energy: CompanionEnergy, range: CompanionRange): EnergyMoves {
  const sets = labelSets(energy, companionCanFly(raw), range);
  const names = new Set<string>();
  for (const c of clips) if (typeof c.name === 'string' && typeof c.set === 'string' && sets.has(c.set)) names.add(c.name);
  return { names, by: 'labels' };
}
