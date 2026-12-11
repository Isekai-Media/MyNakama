import { create } from 'zustand';
import { chooseSpecies, getSpecies, type SpeciesSnapshot } from '../api/species.ts';

/** The installed companions and the chosen one: one store for the Companion Studio's picker and Settings › Companion.
 *  The daemon holds the choice (`settings.companion.species`); this mirrors its last answer. */
interface SpeciesStore {
  snapshot: SpeciesSnapshot | null;
  error: string | null;
  load: (signal?: AbortSignal) => Promise<void>;
  choose: (id: string) => Promise<void>;
}

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export const useSpecies = create<SpeciesStore>((set) => ({
  snapshot: null,
  error: null,
  load: async (signal) => {
    try {
      set({ snapshot: await getSpecies(signal), error: null });
    } catch (err) {
      if (!signal?.aborted) set({ error: message(err, 'could not read the companions') });
    }
  },
  choose: async (id) => {
    try {
      set({ snapshot: await chooseSpecies(id), error: null });
    } catch (err) {
      set({ error: message(err, 'could not choose') });
    }
  },
}));
