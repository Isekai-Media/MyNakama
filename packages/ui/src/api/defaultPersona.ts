/**
 * The default persona (the daemon's routes): the one the Overview's Start starts. The daemon serves it resolved (the
 * stored one, else the active one, else the first created), so a read never needs a second rule here. Shared by the
 * Personas section's badge, the Overview and the first run.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';

export const DEFAULT_PERSONA_ROUTE = '/api/settings/default-persona';

/** What the user reads when a persona could not be made the default (the daemon's 404 means it is gone). */
export const DEFAULT_PERSONA_GONE = 'That persona no longer exists. The list has been read again.';
export const DEFAULT_PERSONA_FAILED = 'The default persona could not be changed.';

/** A refusal from the route, with the daemon's code kept so a caller can tell "gone" from any other failure. */
export class DefaultPersonaError extends Error {
  constructor(message: string, readonly code: 'unknown_persona' | 'failed') {
    super(message);
    this.name = 'DefaultPersonaError';
  }
}

function resolved(body: unknown): string | null {
  const id = (body as { defaultPersona?: unknown } | null)?.defaultPersona;
  return typeof id === 'string' && id ? id : null;
}

/** The resolved default persona's id; null when there is no persona at all. */
export async function getDefaultPersona(signal?: AbortSignal): Promise<string | null> {
  const res = await fetch(daemonHttpUrl(DEFAULT_PERSONA_ROUTE), { signal });
  if (!res.ok) throw new DefaultPersonaError(DEFAULT_PERSONA_FAILED, 'failed');
  return resolved(await res.json());
}

/** Store this persona as the default (null clears it back to the fallback); answers the resolved id after the write. */
export async function setDefaultPersona(id: string | null): Promise<string | null> {
  const res = await fetch(daemonHttpUrl(DEFAULT_PERSONA_ROUTE), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ defaultPersona: id }),
  });
  if (res.status === 404) throw new DefaultPersonaError(DEFAULT_PERSONA_GONE, 'unknown_persona');
  if (!res.ok) throw new DefaultPersonaError(DEFAULT_PERSONA_FAILED, 'failed');
  return resolved(await res.json());
}
