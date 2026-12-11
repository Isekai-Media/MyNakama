/** The persona editor's active tab, remembered per persona per viewer (a convenience in browser storage): every read
 *  and write is guarded, and the editor renders the same without it (General). */
import { isPersonaTabId, type PersonaTabId } from '../lib/personaSections.ts';
import { sectionStore, type SectionStore } from '@nakama/kit';

export const PERSONA_TAB_KEY_PREFIX = 'nakama.personaEditor.tab.';
const DEFAULT_TAB: PersonaTabId = 'general';

export function loadPersonaTab(personaId: string, store: SectionStore | null = sectionStore()): PersonaTabId {
  try {
    const value = store?.getItem(PERSONA_TAB_KEY_PREFIX + personaId) ?? null;
    return isPersonaTabId(value) ? value : DEFAULT_TAB;
  } catch {
    return DEFAULT_TAB;
  }
}

export function savePersonaTab(personaId: string, tab: PersonaTabId, store: SectionStore | null = sectionStore()): void {
  try {
    store?.setItem(PERSONA_TAB_KEY_PREFIX + personaId, tab);
  } catch {
    /* a blocked store only forgets the tab */
  }
}
