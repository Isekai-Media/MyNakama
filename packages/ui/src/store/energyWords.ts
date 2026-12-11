import { create } from 'zustand';
import { readCompanionEnergyWords, type EnergyWords } from '../api/energyWords.ts';

/**
 * The chosen companion's energy words, read once per companion for every control that shows them (the Companion Studio's
 * Movement section and Settings › Companion). `rel` is the manifest the words belong to, so a reader asking for another
 * companion never sees the last one's words.
 */
interface EnergyWordsStore {
  rel: string | null;
  words: EnergyWords | null;
  load: (rel: string | null) => void;
}

export const useEnergyWords = create<EnergyWordsStore>((set, get) => ({
  rel: null,
  words: null,
  load: (rel) => {
    if (get().rel === rel) return;
    set({ rel, words: null });
    // Only a settled answer is kept: after a failed read (undefined) the next load of the same companion tries again.
    void readCompanionEnergyWords(rel).then((words) => {
      if (get().rel !== rel) return;
      set(words === undefined ? { rel: null, words: null } : { words });
    });
  },
}));
