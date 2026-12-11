/**
 * The chosen companion's energy words (a frozen contract): read from its OWN `companion.json`,
 * the very file the stage loads, through the library asset route, and shaped by the engine's own reader
 * (`avatar/companion/energyWords.ts`), so the Studio and the brain never hold two tables. Absent, malformed or no companion
 * is `null` (read fine, no words): the controls then show the labels only, never a default (a fox is never told it flies).
 * A failed read (the fetch threw, or a non-ok status) is `undefined`, so the store does not keep it and reads again.
 */
import type { EnergyWords } from '@nakama/contracts/companion';
import { readEnergyWords } from '../avatar/companion/package/energyWords.ts';
import { avatarAssetUrl } from './avatar.ts';

export type { EnergyWords };

/** The words in `manifestRel`'s companion.json (`SpeciesInfo.manifestRel`), null for none, undefined for a failed read. Never throws. */
export async function readCompanionEnergyWords(manifestRel: string | null, signal?: AbortSignal): Promise<EnergyWords | null | undefined> {
  if (!manifestRel) return null;
  let raw: { energy?: unknown } | null;
  try {
    const res = await fetch(avatarAssetUrl(manifestRel), { signal });
    if (!res.ok) return undefined;
    raw = (await res.json()) as { energy?: unknown } | null;
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || raw.energy === undefined) return null;
  const { value, reasons } = readEnergyWords(raw.energy, 'energy');
  if (value === null) console.warn(`[energy words] ${manifestRel}: the energy block is malformed, so no words show`, reasons);
  return value;
}
