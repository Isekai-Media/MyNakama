/**
 * What a persona needs to work, as a checklist (Nakama ships no starter persona, so each new one is checked). The rows come from the ONE
 * definition, contracts `personaReadiness`: on a saved persona the daemon judges them (`GET /api/personas/:id/readiness`,
 * the start gate's own words for the brain); the new-persona flow's Confirm renders the same function on its draft.
 * This file only draws them.
 */
import { useEffect, useState } from 'react';
import { ReadinessChecklist, type CheckState, type ReadinessItem } from '@nakama/kit';
import type { PersonaReadiness, PersonaReadinessState } from '@nakama/contracts/personas';
import { getPersonaReadiness } from '../api/personas.ts';

/** A missing row blocks the persona; a recommended one works on a default (the kit's "Ready, with notes"). */
const CHECK: Record<PersonaReadinessState, CheckState> = { ok: 'ok', missing: 'blocked', recommended: 'attention' };

/** The rows as the kit's checklist draws them. */
export function readinessItems(readiness: PersonaReadiness): ReadinessItem[] {
  return readiness.rows.map((row) => ({ id: row.id, label: row.label, detail: row.detail, state: CHECK[row.state] }));
}

/** The one line above the rows: all there, or what is still missing, by name. */
export function readinessSummary(readiness: PersonaReadiness): string {
  const missing = readiness.rows.filter((row) => row.state === 'missing').map((row) => row.label);
  return missing.length === 0 ? 'It has everything it needs to work.' : `Still missing: ${missing.join(', ')}.`;
}

/** A shape check on what came back, so an answer that is not a checklist draws nothing instead of failing the page. */
export function isReadiness(value: unknown): value is PersonaReadiness {
  const v = value as Partial<PersonaReadiness> | null;
  return !!v && typeof v === 'object' && typeof v.ready === 'boolean' && Array.isArray(v.rows);
}

export function PersonaReadinessList({ readiness, title = 'What it needs to work' }: { readiness: PersonaReadiness; title?: string }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-body font-medium text-ink">{title}</h2>
      <p role="status" className="text-caption text-ink-muted">{readinessSummary(readiness)}</p>
      <ReadinessChecklist items={readinessItems(readiness)} />
    </section>
  );
}

/** The saved persona's checklist, read from the daemon; read again whenever `refreshKey` changes (a save). A read that
 *  fails draws nothing: the page's own fields still work. */
export function PersonaReadinessCard({ personaId, refreshKey = 0 }: { personaId: string; refreshKey?: number }) {
  const [readiness, setReadiness] = useState<PersonaReadiness | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    getPersonaReadiness(personaId, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setReadiness(isReadiness(value) ? value : null); })
      .catch(() => { if (!controller.signal.aborted) setReadiness(null); });
    return () => controller.abort();
  }, [personaId, refreshKey]);
  return readiness ? <PersonaReadinessList readiness={readiness} /> : null;
}
