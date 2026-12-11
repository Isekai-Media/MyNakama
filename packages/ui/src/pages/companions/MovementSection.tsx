import { useState } from 'react';
import { useSettings } from '../../store/settings.ts';
import { EnergyRangeControls } from '../../components/EnergyRangeControls.tsx';
import { Btn, Collapsible, TextField } from '@nakama/kit';
import {
  DEFAULT_COMPANION_IDLE,
  IDLE_SECONDS,
  normalizeCompanionIdle,
  parseSeconds,
  type SecondsBounds,
} from '../../lib/companionBehaviour.ts';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { DistanceRow } from './DistanceRow.tsx';

/**
 * The streamer's movement settings, the first section of the Movements tab and of no other tab (some
 * streamers want a busy companion, some a sleepy one): the energy and
 * range, the distance (live only, `DistanceRow`), and Idle's lap and rest. `all` hands the energy row the tab's All stop (energy and range
 * on top as filters). The event reactions are not here: they and their cooldowns are edited in the persona editor's
 * Stream tab only (EventReactions.tsx), so "Use the defaults" here puts back the idle rhythm only. Every one saves to the
 * companion's settings the daemon serves and sends to every renderer; an empty field is the engine's own data.
 */
export function MovementSection({ all }: { all?: { on: boolean; onChange: (on: boolean) => void } } = {}) {
  const prefs = useSettings((s) => s.snapshot?.settings.companion as { idle?: unknown } | undefined);
  const save = useSettings((s) => s.save);
  const idle = normalizeCompanionIdle(prefs?.idle);
  const tuned = idle.lapSeconds !== null || idle.restSeconds !== null;

  return (
    <Collapsible id="movements.settings" title={STUDIO_COPY.movementTitle}>
      <section aria-label={STUDIO_COPY.movementTitle} className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-caption text-ink-muted">{STUDIO_COPY.movementSentence}</p>
          {tuned && (
            <Btn variant="quiet" onClick={() => void save({ companion: { idle: DEFAULT_COMPANION_IDLE } })}>
              Use the defaults
            </Btn>
          )}
        </div>

        <EnergyRangeControls withSentences {...(all ? { all } : {})} />

        {/* Beside the range: the distance the body is at, live only (the distance axis). */}
        <DistanceRow />

        <div className="flex flex-col gap-2">
          <h3 className="text-eyebrow text-ink-muted">{STUDIO_COPY.idleTitle}</h3>
          <p className="text-caption text-ink-muted">{STUDIO_COPY.idleSentence}</p>
          <div className="flex flex-wrap gap-3">
            <SecondsField label="Lap" value={idle.lapSeconds} bounds={IDLE_SECONDS} onSave={(v) => void save({ companion: { idle: { lapSeconds: v } } })} />
            <SecondsField label="Rest" value={idle.restSeconds} bounds={IDLE_SECONDS} onSave={(v) => void save({ companion: { idle: { restSeconds: v } } })} />
          </div>
        </div>
      </section>
    </Collapsible>
  );
}

/**
 * A seconds field (the kit's box) that saves on commit (leaving it, or Enter): empty is the default (null), a number
 * inside the bounds is kept, anything else says why and saves nothing. The saved value comes back through the settings
 * snapshot, which re-seeds the box.
 */
export function SecondsField({ label, value, bounds, onSave }: {
  label: string;
  value: number | null;
  bounds: SecondsBounds;
  onSave: (value: number | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const commit = (text: string): void => {
    const parsed = parseSeconds(text, bounds);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    if (parsed.value !== value) onSave(parsed.value);
  };
  return (
    <div className="w-24">
      <TextField
        key={value === null ? 'default' : String(value)}
        label={`${label} (s)`}
        defaultValue={value === null ? '' : String(value)}
        placeholder="Default"
        error={error}
        onCommit={commit}
      />
    </div>
  );
}
