import { useEffect } from 'react';
import { useSettings } from '../store/settings.ts';
import { useProfile } from '../store/profile.ts';
import { useSpecies } from '../store/species.ts';
import { useEnergyWords } from '../store/energyWords.ts';
import { companionManifestRel } from '../lib/species.ts';
import type { CompanionPreferences } from '../lib/companionPrefs.ts';
import { ANY_ENERGY, ENERGY_CHOICES, RANGE_CHOICES, energySentence, liveLevel, offered, shownEnergy, shownRange, type CompanionEnergy } from '../lib/companionMotion.ts';
import { STUDIO_COPY } from '../lib/companionStudio.ts';
import { Btn, Segmented } from '@nakama/kit';

/** The Movement tab's Any stop: the energy `any` (B3), sent like a level. */
type EnergyStop = CompanionEnergy | typeof ANY_ENERGY;

/**
 * Energy (Idle, Calm, Lively, Hyper) and Range (Everywhere, Ground only, Air only): one component in the Companion
 * Studio's Movement section, Settings › Companion and the OBS tab. Saved in companion prefs; the daemon sends the resolved values to every
 * renderer. Unset shows the profile's default, and "Use the default" gives a choice back to it. The energy's sentence is
 * the chosen companion's own line (species store, then its companion.json); with no words, the label stands alone.
 * The row checks the energy the companion is IN (the daemon's `live`, energy display syncs): when the brain moved it off
 * the setting, that stop is checked and a line marks it live; the setting is not touched until a stop is picked.
 *
 * The range row is the same: it lights the range IN FORCE (`live.range`), marks it live when the brain moved it off the
 * setting, and offers only the ranges this companion has (`live.reach`); a companion that cannot fly has Ground only.
 * The energy stops are the energies it has.
 *
 * `all` (the Companion Studio's Movement tab only): a fifth stop, Any, first (B3, 2026-11-30: it was "All", a view
 * that saved nothing). It sends `{energy:'any'}` through the same save as a level: the daemon never saves it, asks the
 * body for it, and the body picks its own level; the tab shows every move (`all.on`). It shows as chosen while the
 * daemon's live energy is `any`. A level stop is a told level: it is saved, also when it is the one in force, which
 * ends Any. Where there is no Any stop (Settings, the OBS tab), a live `any` checks the saved level and marks Any live.
 */
export function EnergyRangeControls({ withSentences = false, all }: { withSentences?: boolean; all?: { on: boolean; onChange: (on: boolean) => void } }) {
  const prefs = useSettings((s) => s.snapshot?.settings.companion as Partial<CompanionPreferences> | undefined);
  const save = useSettings((s) => s.save);
  const profile = useProfile((s) => s.profile);
  const species = useSpecies((s) => s.snapshot);
  const rel = companionManifestRel(species?.species.find((c) => c.id === species.chosen));
  const words = useEnergyWords((s) => (s.rel === rel ? s.words : null));
  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
    if (!useSpecies.getState().snapshot) void useSpecies.getState().load();
  }, []);
  useEffect(() => { useEnergyWords.getState().load(rel); }, [rel]);
  const liveEnergy = useSettings((s) => s.snapshot?.live?.energy ?? null);
  // `any` is no level: the level row reads it as none, and the Any stop (or the live mark) shows it.
  const live = liveLevel(liveEnergy), picks = liveEnergy === ANY_ENERGY, anyOn = !!all && (all.on || picks);
  const energy = shownEnergy(prefs?.energy ?? null, profile, live);
  const saved = shownEnergy(prefs?.energy ?? null, profile);
  // The range in force and what this companion can reach: the daemon's `live`, kept in step on
  // `companion.live`, so a range the brain sets lights here at once and a walker is never offered the air.
  const liveRange = useSettings((s) => s.snapshot?.live?.range ?? null);
  const reach = useSettings((s) => s.snapshot?.live?.reach);
  const range = shownRange(prefs?.range ?? null, liveRange);
  const savedRange = shownRange(prefs?.range ?? null);
  const ranges = offered(RANGE_CHOICES, reach?.ranges);
  const groundOnly = ranges.length === 1;
  // A walker's one range is no choice of the user's: it never counts as chosen.
  const chosen = picks || !energy.isDefault || (!groundOnly && !range.isDefault);
  const labelOf = (id: CompanionEnergy) => ENERGY_CHOICES.find((c) => c.id === id)!.label;
  const rangeLabel = (id: string) => RANGE_CHOICES.find((c) => c.id === id)!.label;
  const energyLine = anyOn ? STUDIO_COPY.anyLine : energySentence(words, energy.id)?.replace(/[.!?\s]+$/, '');
  const levels = offered(ENERGY_CHOICES, reach?.energies).map((c) => ({ ...c, sentence: energySentence(words, c.id) }));
  const stops: ReadonlyArray<{ id: EnergyStop; label: string; sentence?: string }> = all ? [{ id: ANY_ENERGY, label: STUDIO_COPY.anyLabel, sentence: STUDIO_COPY.anyStop }, ...levels] : levels;
  // One door for every stop: Any is sent like a level, and a level told after Any is saved and ends it.
  const pick = (id: EnergyStop): void => {
    all?.onChange(id === ANY_ENERGY);
    void save({ companion: { energy: id } });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented<EnergyStop> label="Energy" choices={stops} value={anyOn ? ANY_ENERGY : energy.id} isDefault={!anyOn && !picks && energy.isDefault} onPick={pick} />
        <Segmented label="Range" choices={ranges} value={range.id} isDefault={groundOnly || range.isDefault} onPick={(id) => void save({ companion: { range: id } })} />
        {chosen && (
          <Btn variant="quiet" onClick={() => void save({ companion: { energy: null, range: null } })}>
            Use the default
          </Btn>
        )}
      </div>
      {withSentences && (
        <p className="text-caption text-ink-muted">
          {energyLine && `${energyLine[0]!.toUpperCase()}${energyLine.slice(1)}. `}{RANGE_CHOICES.find((c) => c.id === range.id)?.sentence}
          {!chosen && ' This is the default for how you use Nakama.'}
        </p>
      )}
      {groundOnly ? (
        <p data-range-ground-only="" className="text-caption text-ink-muted">{STUDIO_COPY.rangeGroundOnly}</p>
      ) : range.isLive && (
        <p data-range-live="" className="text-caption text-ink-muted">{STUDIO_COPY.rangeLive(rangeLabel(range.id), rangeLabel(savedRange.id))}</p>
      )}
      {/* A live any where no Any stop shows it (Settings, the OBS tab): the mark names it. */}
      {picks && !all ? (
        <p data-energy-live="" className="text-caption text-ink-muted">{STUDIO_COPY.energyLive(STUDIO_COPY.anyLabel, labelOf(saved.id))}</p>
      ) : energy.isLive && (
        <p data-energy-live="" className="text-caption text-ink-muted">{STUDIO_COPY.energyLive(labelOf(energy.id), labelOf(saved.id))}</p>
      )}
    </div>
  );
}
