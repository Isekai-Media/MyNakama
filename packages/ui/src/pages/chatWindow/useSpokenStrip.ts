import { useEffect, useState } from 'react';
import { getPersona } from '../../api/personas.ts';
import { fetchSpokenHistory, subscribeSpoken } from '../../components/spokenFeed.ts';
import { useChatWindow } from '../../store/chatWindow.ts';
import { stripDisplayName, type StripReply } from './spokenStrip.ts';

type PersonaLookup = (id: string, signal?: AbortSignal) => Promise<{ displayName?: string; name?: string }>;

/** The names we lack, from the persona records. A failed lookup is left out, so the next reply asks again. */
export async function lookupPersonaNames(
  ids: readonly string[], known: ReadonlyMap<string, string>, lookup: PersonaLookup = getPersona, signal?: AbortSignal,
): Promise<ReadonlyMap<string, string>> {
  const found = await Promise.all(ids.filter(id => !known.has(id)).map(async id => {
    try {
      const persona = await lookup(id, signal);
      return [id, stripDisplayName(persona.displayName || persona.name)] as const;
    } catch {
      return null;
    }
  }));
  return new Map(found.filter(pair => pair !== null));
}

/**
 * Feeds the store while the page is open: subscribe first, so a line spoken during the read is not lost, then seed
 * from the daemon's history, so a reload or a visit to the gear keeps the lines. The reducer drops the repeats, and
 * the feed itself reconnects. A refused read leaves the live feed up.
 */
export function useSpokenFeed(): void {
  useEffect(() => {
    const push = useChatWindow.getState().pushUtterance;
    const stop = subscribeSpoken(push);
    const controller = new AbortController();
    void fetchSpokenHistory({ signal: controller.signal }).then(rows => {
      if (controller.signal.aborted) return;
      for (const row of rows) push(row);
    }).catch(() => { /* The live feed stays up during an HTTP outage. */ });
    return () => { controller.abort(); stop(); };
  }, []);
}

/** The display name per persona on the strip, keyed by a Map so an id is only ever data. */
export function usePersonaNames(replies: readonly StripReply[]): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const newest = replies.at(-1)?.replyId;
  useEffect(() => {
    const ids = [...new Set(replies.map(reply => reply.personaId))];
    if (ids.every(id => names.has(id))) return;
    const controller = new AbortController();
    void lookupPersonaNames(ids, names, getPersona, controller.signal).then(found => {
      if (controller.signal.aborted || found.size === 0) return;
      setNames(current => new Map([...current, ...found]));
    });
    return () => controller.abort();
    // A new reply is the moment to ask again; `names` changing is this effect's own answer.
  }, [newest]);
  return names;
}
