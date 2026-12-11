import { useMemo } from 'react';
import { usePersonas } from '../store/personas.ts';

/** The one name a person reads for a persona: its display name, else its name. The id is a folder name and is shown
 *  only when the persona has neither, so a renamed persona never shows its old id. */
export function personaShownName(persona: { id: string; name?: string; displayName?: string }): string {
  return persona.displayName || persona.name || persona.id;
}

/** Each known persona's name as the person reads it (`personaShownName`), by id: who answered a chat line. */
export function usePersonaNameMap(): ReadonlyMap<string, string> {
  const byId = usePersonas((s) => s.byId);
  return useMemo(() => new Map(Object.values(byId).map((p) => [p.id, personaShownName(p)])), [byId]);
}
