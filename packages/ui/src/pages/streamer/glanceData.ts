import { daemonHttpUrl } from '../../lib/daemon.ts';
import type { PlatformsView } from '@nakama/contracts/stream';
import type { ObsCheck } from '@nakama/contracts/obs';
import type { SpeciesSnapshot } from '@nakama/contracts/species';
import type { ChatEvent } from '../../api/events.ts';

export interface GlanceData {
  platforms?: PlatformsView;
  health?: { ok: boolean; version: string; commit?: string };
  species?: Pick<SpeciesSnapshot, 'chosen'>;
  chat?: { events: Array<Pick<ChatEvent, 'platform' | 'ts'>> };
  obs?: ObsCheck;
}

export const HISTORY_LIMIT = 500;
const READ_TIMEOUT_MS = 10_000;
const READS = {
  platforms: '/api/platforms', health: '/api/health', species: '/api/species',
  chat: `/api/chat?limit=${HISTORY_LIMIT}`, obs: '/api/streamer-setup/obs',
} as const;

async function request(path: string, signal: AbortSignal): Promise<unknown> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), READ_TIMEOUT_MS);
  try {
    const response = await fetch(daemonHttpUrl(path), { signal: AbortSignal.any([signal, timeout.signal]) });
    if (!response.ok) throw new Error(`Read failed: ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timer); }
}

/** Independent failures remain unknown. Called on opening or explicit refresh, never on a timer. */
export async function readGlance(signal: AbortSignal, read = request): Promise<GlanceData> {
  const results = await Promise.all(Object.entries(READS).map(async ([key, path]) => {
    try { return [key, await read(path, signal)] as const; }
    catch { return [key, undefined] as const; }
  }));
  return Object.fromEntries(results) as GlanceData;
}
