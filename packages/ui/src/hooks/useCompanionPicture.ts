import { useMemo } from 'react';
import type { SpeciesSnapshot } from '../api/species.ts';
import type { PersonaRuntimeState } from '../api/events.ts';
import { useRuntime } from '../store/runtime.ts';
import { useSpecies } from '../store/species.ts';

/** Which companion a picture shows and in which pose: the one rule every companion picture reads. */
interface CompanionPicture {
  /** The chosen companion's id (one app-wide choice; a persona has none of its own), or null before the daemon answers. */
  companion: string | null;
  /** Its name as the companion list gives it. */
  name: string | undefined;
  /** Awake while a persona runs on the daemon; asleep otherwise (stopped, starting, failed, or the daemon away). The
   *  kit's CompanionPresence turns it into the pose (PRESENCE_POSE) and the caption. */
  awake: boolean;
}

/**
 * The rule, from what the daemon last said: the companion is the chosen one, awake once a persona is running and asleep
 * while none is. Whether a stream is on air plays no part, so it reads the same for a streamer and anyone else.
 */
export function companionPicture(
  species: SpeciesSnapshot | null,
  runtime: Readonly<Record<string, { state: PersonaRuntimeState } | undefined>>,
): CompanionPicture {
  const companion = species?.chosen ?? null;
  const awake = Object.values(runtime).some((r) => r?.state === 'running');
  return {
    companion,
    name: companion ? species?.species.find((s) => s.id === companion)?.name : undefined,
    awake,
  };
}

/** The companion picture for the screen that draws one (the side rail's foot, the Overview's companion card). */
export function useCompanionPicture(): CompanionPicture {
  const species = useSpecies((s) => s.snapshot);
  const runtime = useRuntime((s) => s.byId);
  return useMemo(() => companionPicture(species, runtime), [species, runtime]);
}
