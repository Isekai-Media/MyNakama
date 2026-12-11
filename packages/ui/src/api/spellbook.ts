import { daemonHttpUrl } from '../lib/daemon.ts';
import { SPELLBOOK_ROUTE, SPELLBOOK_V, type Spellbook } from '@nakama/contracts/spellbook';

export type { Spellbook };

/** One read of the selected companion's Spellbook: the book; none (the daemon's 404, no companion installed); or
 *  unavailable (the daemon did not answer, or answered with something that is no book of this version). */
export type SpellbookRead = { state: 'book'; book: Spellbook } | { state: 'none' } | { state: 'unavailable' };

const isBook = (x: unknown): x is Spellbook => {
  const b = x as Partial<Spellbook> | null;
  return !!b && b.v === SPELLBOOK_V && !!b.companion && typeof b.companion.id === 'string' && Array.isArray(b.chapters);
};

/** `GET /api/spellbook`, built by the daemon on every call; never throws (an aborted read rejects as fetch does). */
export async function readSpellbook(signal?: AbortSignal): Promise<SpellbookRead> {
  let res: Response;
  try {
    res = await fetch(daemonHttpUrl(SPELLBOOK_ROUTE), { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    return { state: 'unavailable' };
  }
  if (res.status === 404) return { state: 'none' };
  if (!res.ok) return { state: 'unavailable' };
  const body: unknown = await res.json().catch(() => null);
  return isBook(body) ? { state: 'book', book: body } : { state: 'unavailable' };
}
