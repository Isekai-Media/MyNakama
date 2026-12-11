import { DISTANCE_NAMES, type DistanceLevel } from '@nakama/contracts/skillBook';
import { postAvatarCommand } from '../../api/avatar.ts';
import { useSettings } from '../../store/settings.ts';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { Segmented } from '@nakama/kit';

/** The three stops, in the row's order; the stage names come from the skill book, never a second mapping. */
const DISTANCE_CHOICES: ReadonlyArray<{ id: DistanceLevel; label: string; sentence: string }> = [
  { id: 'default', label: 'Default', sentence: STUDIO_COPY.distanceDefault },
  { id: 'close_up', label: 'Close-up', sentence: STUDIO_COPY.distanceCloseUp },
  { id: 'far', label: 'Far', sentence: STUDIO_COPY.distanceFar },
];

/**
 * The distance row (the distance axis, 2026-11-20), beside the range in the Movement section. It lights the level the
 * engine is actually at (`live.distance`, pushed on `companion.live` and re-read with the settings on a `/ws`
 * reconnect); between stops it lights nothing and says it is moving; with no body it says so and cannot be picked.
 * A pick sends the level's stage name (`DISTANCE_NAMES`) through the same move door the brain's `distance` row uses.
 * Live only, never saved: the row comes back lit by the engine's own report, not by the pick.
 */
export function DistanceRow() {
  const distance = useSettings((s) => s.snapshot?.live?.distance);
  const connected = distance?.connected === true;
  const level = connected ? distance.level : null;
  // Only the stops this body lists (`live.reach`); with no body (or an old daemon) all three, greyed.
  const has = useSettings((s) => s.snapshot?.live?.reach?.distances);
  const choices = connected && has?.length ? DISTANCE_CHOICES.filter((c) => has.includes(c.id)) : DISTANCE_CHOICES;
  const pick = (id: DistanceLevel): void => {
    void postAvatarCommand({ cmd: 'move', action: DISTANCE_NAMES[id] }).catch(() => undefined);
  };
  const line = !connected ? STUDIO_COPY.distanceNoBody : level === null ? STUDIO_COPY.distanceMoving : STUDIO_COPY.distanceSentence;
  return (
    <div data-distance-row="" className="flex flex-col gap-1.5">
      <Segmented<DistanceLevel> label={STUDIO_COPY.distanceLabel} choices={choices} value={level} isDefault={false} disabled={!connected} onPick={pick} />
      <p className="text-caption text-ink-muted">{line}</p>
    </div>
  );
}
