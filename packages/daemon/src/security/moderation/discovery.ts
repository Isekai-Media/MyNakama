import { MODERATION_ACTION_NAMES, type ModerationAction, type ModerationPlatform } from './actions.js';
import type { ActionAvailability } from '@nakama/contracts/security';
export type { ActionAvailability, ModerationStatus } from '@nakama/contracts/security';

export type ReadActions = () => Promise<{ ok: boolean; data?: Record<string, unknown> }>;
const CACHE_MS = 5_000;
const READ_TIMEOUT_MS = 5_000;
const MAX_ACTIONS = 10_000;
const unavailable = (): ActionAvailability => ({ known: false, available: {} });

/** GetActions returns enabled/name rows. Only unique enabled members of our fixed set are usable. */
function availableFrom(response: Awaited<ReturnType<ReadActions>>): ActionAvailability {
  const rows: unknown = response.data?.actions;
  if (!response.ok || !Array.isArray(rows) || rows.length > MAX_ACTIONS) return unavailable();
  const names = new Map<string, { count: number; enabled: boolean }>();
  for (const value of rows) {
    if (!value || typeof value !== 'object') return unavailable();
    const row = value as Record<string, unknown>;
    if (typeof row.name !== 'string' || typeof row.enabled !== 'boolean') return unavailable();
    const entry = names.get(row.name);
    if (entry) entry.count += 1;
    else names.set(row.name, { count: 1, enabled: row.enabled });
  }
  const available: ActionAvailability['available'] = {};
  for (const [platform, actions] of Object.entries(MODERATION_ACTION_NAMES)) {
    available[platform as ModerationPlatform] = Object.entries(actions)
      .filter(([, name]) => { const match = names.get(name); return match?.count === 1 && match.enabled; })
      .map(([action]) => action as ModerationAction);
  }
  return { known: true, available };
}

/** One bounded/coalesced read per cache interval; failures replace stale success. No action execution. */
export function createActionDiscovery(read: ReadActions): () => Promise<ActionAvailability> {
  let cached = unavailable();
  let expiresAt = 0;
  let pending: Promise<ActionAvailability> | undefined;
  return () => {
    if (pending) return pending;
    if (Date.now() < expiresAt) return Promise.resolve(cached);
    pending = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          Promise.resolve().then(read),
          new Promise<{ ok: false }>(resolve => { timer = setTimeout(() => resolve({ ok: false }), READ_TIMEOUT_MS); }),
        ]);
        cached = availableFrom(response);
      } catch { cached = unavailable(); }
      finally { clearTimeout(timer); expiresAt = Date.now() + CACHE_MS; pending = undefined; }
      return cached;
    })();
    return pending;
  };
}
