/**
 * WHAT THIS COMPANION CAN REACH: some companions have no air (the fox cannot fly), so a loaded companion says which
 * ranges, energies and distances it has. Pure: the daemon, the Studio and the brief
 * all read the same three lists from here, so none of them can offer what another refuses.
 *
 * THE RANGE RULE (one rule, named once): a companion that flies (`companionCanFly`, the one flight rule) has all three
 * ranges; one that does not has one, `ground`. A saved range outside the list is CLAMPED where it takes force (the
 * saved value is kept, so a switch back to a flier restores it); a range the BRAIN asks for outside the list is
 * REFUSED. Neither is ever shown as chosen: what a page shows is the range in force.
 */
import type { CompanionEnergy, CompanionRange } from './avatar.js';
import type { MoveRegistry } from './body.js';
import { companionCanFly } from './companion.js';
import { DISTANCE_LEVELS, DISTANCE_NAMES, type DistanceLevel } from './skillBook.js';

/** Every range, in the order a control shows them. */
export const ALL_RANGES: readonly CompanionRange[] = ['everywhere', 'ground', 'air'];
/** The one range of a companion that cannot fly. */
const GROUND_RANGE: CompanionRange = 'ground';
/** Every energy, in the order a control shows them. */
const ALL_ENERGIES: readonly CompanionEnergy[] = ['idle', 'calm', 'lively', 'hyper'];

/** What one companion offers, read from it: the Studio shows only these, and the brief names only these. */
export interface CompanionReach {
  /** Whether it flies (the one flight rule); null = not known yet (no companion read). */
  flies: boolean | null;
  ranges: CompanionRange[];
  energies: CompanionEnergy[];
  /** The distance stops its body lists now; empty with no body connected (a distance is a move, it needs a body). */
  distances: DistanceLevel[];
}

/** The ranges of a companion: all three for a flier (and while it is not known yet), `ground` alone otherwise. */
export function rangesFor(flies: boolean | null): CompanionRange[] {
  return flies === false ? [GROUND_RANGE] : [...ALL_RANGES];
}

/** The range that takes force: the wanted one when the companion has it, else its first (a walker's is `ground`). */
export function clampRange(range: CompanionRange, flies: boolean | null): CompanionRange {
  const ranges = rangesFor(flies);
  return ranges.includes(range) ? range : ranges[0]!;
}

const isEnergy = (v: unknown): v is CompanionEnergy => (ALL_ENERGIES as readonly unknown[]).includes(v);

/**
 * Read what a companion can reach from its manifest (raw JSON, as the daemon reads it) and, when a body is connected,
 * its live move registry. Energies: the body's listed ones when it sends a list, else the manifest's energy words,
 * else all four (the director's cadence runs on every body; only the words differ). Distances: the stops whose stage
 * name the body's actions list. Flight: the manifest's, by the one rule; with no manifest, the body's own word.
 */
export function companionReach(args: { manifest?: unknown; registry?: MoveRegistry | null }): CompanionReach {
  const { manifest, registry } = args;
  const flies = manifest !== undefined && manifest !== null ? companionCanFly(manifest)
    : typeof registry?.body?.fly === 'boolean' ? registry.body.fly : null;
  const listed = registry?.energies?.map((e) => e.name).filter(isEnergy);
  const words = manifest && typeof manifest === 'object' ? (manifest as { energy?: unknown }).energy : undefined;
  const worded = words && typeof words === 'object' ? ALL_ENERGIES.filter((e) => typeof (words as Record<string, unknown>)[e] === 'string') : [];
  const energies = listed?.length ? ALL_ENERGIES.filter((e) => listed.includes(e)) : worded.length ? worded : [...ALL_ENERGIES];
  const actions = new Set(registry?.actions.map((a) => a.name) ?? []);
  const distances = DISTANCE_LEVELS.filter((d) => actions.has(DISTANCE_NAMES[d]));
  return { flies, ranges: rangesFor(flies), energies, distances };
}

/** A range's plain words, as the brief and the Studio both say it. */
export const RANGE_WORDS: Readonly<Record<CompanionRange, string>> = { everywhere: 'everywhere', ground: 'ground only', air: 'air only' };
