/**
 * The companion's energy and range (the energy-modes contract), and the Showcase readout, in the words the Companion
 * Studio, Settings › Companion and the OBS tab show. An unset choice shows the profile's default, resolved by the very
 * rule the daemon sends to every renderer (settings/companionPrefs.ts). The sentence under an energy is the chosen
 * companion's OWN line (its `companion.json` `energy`, finding 11), never a table here: a companion with no words shows
 * the label only.
 */
import { ANY_ENERGY, resolveEnergy, resolveRange, type SessionEnergyName } from '@nakama/contracts/settings';
import type { CompanionEnergy, CompanionRange } from '@nakama/contracts/avatar';
import type { EnergyWords } from '@nakama/contracts/companion';
import type { PreviewReadout } from './previewBridge.ts';
import type { KnownProfile } from './profile.ts';

export type { CompanionEnergy, CompanionRange, SessionEnergyName };
export { ANY_ENERGY };

/** The live energy as a level: `any` (B3: the body picks its own level) is no level, so a row of levels reads it as none. */
export const liveLevel = (live: SessionEnergyName | null): CompanionEnergy | null => (live === ANY_ENERGY ? null : live);

export const ENERGY_CHOICES: ReadonlyArray<{ id: CompanionEnergy; label: string }> = [
  { id: 'idle', label: 'Idle' },
  { id: 'calm', label: 'Calm' },
  { id: 'lively', label: 'Lively' },
  { id: 'hyper', label: 'Hyper' },
];

/** The chosen companion's line for an energy, or undefined when it has no words (then the label stands alone). */
export function energySentence(words: EnergyWords | null, id: CompanionEnergy): string | undefined {
  return words?.[id];
}

export const RANGE_CHOICES: ReadonlyArray<{ id: CompanionRange; label: string; sentence: string }> = [
  { id: 'everywhere', label: 'Everywhere', sentence: 'On the ground and in the air.' },
  { id: 'ground', label: 'Ground only', sentence: 'It walks, sits and perches, and never flies.' },
  { id: 'air', label: 'Air only', sentence: 'It hovers, flies and lands, and perches.' },
];

/**
 * The energy a row shows: the one the companion is in. `live` is the daemon's energy in force (a brain request the
 * renderer accepted; `companion.live`); when it differs from what the setting resolves to, it is shown and marked
 * live, and it is no longer the default. The setting itself is never changed by a live energy.
 */
export function shownEnergy(setting: CompanionEnergy | null, profile: KnownProfile, live: CompanionEnergy | null = null): { id: CompanionEnergy; isDefault: boolean; isLive: boolean } {
  const saved = resolveEnergy(setting, profile ?? null);
  if (live && live !== saved) return { id: live, isDefault: false, isLive: true };
  return { id: saved, isDefault: setting === null, isLive: false };
}

/**
 * The range a row shows: the one in force. `live` is the daemon's range in force (`companion.live`: the brain's session
 * range, else the saved one, clamped to what the companion can reach); when it differs from the setting it is shown and
 * marked live, so a saved Air only on a companion that cannot fly is never shown as chosen.
 */
export function shownRange(setting: CompanionRange | null, live: CompanionRange | null = null): { id: CompanionRange; isDefault: boolean; isLive: boolean } {
  const saved = resolveRange(setting);
  if (live && live !== saved) return { id: live, isDefault: false, isLive: true };
  return { id: saved, isDefault: setting === null, isLive: false };
}

/** The choices this companion has (`live.reach`, read from it): only those are offered. No list (an old daemon): all. */
export function offered<T extends { id: string }>(choices: ReadonlyArray<T>, has: readonly string[] | undefined): T[] {
  return has ? choices.filter((c) => has.includes(c.id)) : [...choices];
}

/** The engine's work is ms per second, so 10 ms/s is 1% of one core (not the process's CPU). */
const MS_PER_PERCENT_OF_A_CORE = 10;

export function formatReadout(r: PreviewReadout): string {
  const core = (r.workMsPerSecond / MS_PER_PERCENT_OF_A_CORE).toFixed(1);
  return `${Math.round(r.fps)} fps · ${Math.round(r.behavioursPerMinute)} behaviours/min · ${core}% of a core`;
}
