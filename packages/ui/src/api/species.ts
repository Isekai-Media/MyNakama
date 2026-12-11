import { daemonHttpUrl } from '../lib/daemon.ts';
import type { SpeciesDetail, SpeciesInfo, SpeciesSnapshot } from '@nakama/contracts/species';

export type { SpeciesDetail, SpeciesInfo, SpeciesSnapshot };

async function speciesRequest(init?: RequestInit): Promise<SpeciesSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/species'), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      detail = body.message ?? body.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return (await res.json()) as SpeciesSnapshot;
}

/** The installed companions and the one in use (the chosen one, or the default when none is chosen or the choice is gone). */
export function getSpecies(signal?: AbortSignal): Promise<SpeciesSnapshot> {
  return speciesRequest({ signal });
}

export function chooseSpecies(id: string): Promise<SpeciesSnapshot> {
  return speciesRequest({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
}

/**
 * Which companion last loaded, which one's last load failed, and where the way back from the companion in use goes (the
 * daemon's companion-load.json, never the saved pick; packages/daemon/src/settings/companionLoad.ts). Local here, so the
 * contracts package stays unchanged.
 */
export interface CompanionLoadRecord {
  lastGood: string | null;
  failed: string | null;
  wayBack: string | null;
}

async function loadRequest(init?: RequestInit): Promise<CompanionLoadRecord> {
  const res = await fetch(daemonHttpUrl('/api/species/load'), init);
  if (!res.ok) throw new Error(res.statusText);
  return (await res.json()) as CompanionLoadRecord;
}

export function getCompanionLoad(signal?: AbortSignal): Promise<CompanionLoadRecord> {
  return loadRequest({ signal });
}

/** The studio's word on a staged load's end: it finished (ok) or it failed. */
export function reportCompanionLoad(id: string, ok: boolean): Promise<CompanionLoadRecord> {
  return loadRequest({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ok }) });
}

/** One companion's page: its movements, model, voices and effects, read from its package. */
export async function getSpeciesDetail(id: string, signal?: AbortSignal): Promise<SpeciesDetail> {
  const res = await fetch(daemonHttpUrl(`/api/species/${encodeURIComponent(id)}`), { signal });
  if (!res.ok) throw new Error(res.status === 404 ? 'this companion is not installed' : res.statusText);
  return (await res.json()) as SpeciesDetail;
}
