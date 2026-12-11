/**
 * The Personas screen's default persona: the daemon's resolved default (A2: the stored one, else
 * the active one, else the first created), read on every change of the list, and Make default, which moves the badge
 * at once and stores it through `PUT /api/settings/default-persona`. A refused store puts the badge back where it was.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PERSONA_FAILED, DefaultPersonaError, getDefaultPersona, setDefaultPersona,
} from '../../api/defaultPersona.ts';

interface DefaultPersonaApi {
  get: (signal?: AbortSignal) => Promise<string | null>;
  set: (id: string | null) => Promise<string | null>;
}

const API: DefaultPersonaApi = { get: getDefaultPersona, set: setDefaultPersona };

interface DefaultPersonaView {
  /** The resolved default's id; undefined while it is read or when it could not be. */
  id: string | null | undefined;
  /** A Make default is on its way. */
  pending: boolean;
  error: string | null;
  make: (id: string) => Promise<void>;
}

/**
 * One Make default, without React: shows the new default at once, stores it, then shows what the daemon resolved.
 * On a refusal the shown default goes back to `before` and the refusal's words are returned; a 404 (the persona is
 * gone) also asks for the list to be read again.
 */
export async function makeDefault(
  id: string,
  before: string | null | undefined,
  show: (id: string | null | undefined) => void,
  api: Pick<DefaultPersonaApi, 'set'>,
  refresh: () => Promise<void>,
): Promise<string | null> {
  show(id);
  try {
    show(await api.set(id));
    return null;
  } catch (err) {
    show(before);
    if (err instanceof DefaultPersonaError && err.code === 'unknown_persona') void refresh();
    return err instanceof Error ? err.message : DEFAULT_PERSONA_FAILED;
  }
}

/** The screen's hook: `listKey` changes whenever the list does (a persona added, deleted, turned on), so the read follows. */
export function useDefaultPersona(listKey: string, refresh: () => Promise<void>, api: DefaultPersonaApi = API): DefaultPersonaView {
  const [id, setId] = useState<string | null | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const current = useRef(id);
  current.current = id;

  useEffect(() => {
    if (busy.current) return;
    const controller = new AbortController();
    api.get(controller.signal)
      .then((next) => { setId(next); setError(null); })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setId(undefined);
        setError(err instanceof Error ? err.message : DEFAULT_PERSONA_FAILED);
      });
    return () => controller.abort();
  }, [listKey, api]);

  const make = useCallback(async (next: string): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const refused = await makeDefault(next, current.current, setId, api, refresh);
    busy.current = false;
    setPending(false);
    setError(refused);
  }, [api, refresh]);

  return { id, pending, error, make };
}
