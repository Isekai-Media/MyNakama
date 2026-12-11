import { sectionStore, type SectionStore } from '@nakama/kit';

/** What the kit's fold store holds for a section this viewer closed (the kit keeps it private; folded.test.tsx guards it). */
const CLOSED = 'closed';

/**
 * A fold store under which a section starts CLOSED (the General card's sections start
 * collapsed). It reads the browser's store as it is, so a section the viewer opened stays open; a section never touched
 * reads closed. Writes go straight through. With no store (a private window) every section starts closed.
 */
export function closedFirst(store: SectionStore | null = sectionStore()): SectionStore {
  return {
    getItem: (key) => {
      try { return store?.getItem(key) ?? CLOSED; } catch { return CLOSED; }
    },
    setItem: (key, value) => { store?.setItem(key, value); },
  };
}

/** The id prefix of the General card's top sections; new ids, so an old stored "open" does not keep them open. */
export const GENERAL_SECTION = 'memory.general.section';
