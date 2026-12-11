import { daemonHttpUrl } from '../lib/daemon.ts';

/** Owned/effective tier. `free` is the lite tier. */
export type EntitlementTier = 'free' | 'pro' | 'ultra';

/** UI-friendly snapshot returned by GET /api/entitlement (mirrors Entitlement.snapshot). */
export interface EntitlementSnapshot {
  /** The OWNED base tier (ignoring trial/override). */
  tier: EntitlementTier;
  /** The tier in EFFECT now: dev override > active trial (→pro) > owned. */
  effectiveTier: EntitlementTier;
  trialActive: boolean;
  trialRemainingMs: number;
  trialUsed: boolean;
  /** Dev simulation override, or null when off. */
  devOverride: EntitlementTier | null;
}

async function readError(res: Response): Promise<string> {
  let detail = res.statusText;
  try {
    const body = (await res.json()) as { error?: string; message?: string };
    detail = body.message ?? body.error ?? detail;
  } catch {
    /* ignore */
  }
  return detail;
}

export async function getEntitlement(signal?: AbortSignal): Promise<EntitlementSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/entitlement'), { signal });
  if (!res.ok) throw new Error(`get entitlement ${res.status}`);
  return (await res.json()) as EntitlementSnapshot;
}

/** Activate the one-time 3-day Pro trial (free tier only). Throws with the daemon's reason on 409. */
export async function activateTrial(): Promise<EntitlementSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/entitlement/trial'), { method: 'POST' });
  if (!res.ok) throw new Error(`trial failed (${res.status}): ${await readError(res)}`);
  const body = (await res.json()) as { snapshot: EntitlementSnapshot };
  return body.snapshot;
}

/** Dev-only: force an effective tier (or null to clear the override). */
export async function setDevOverride(tier: EntitlementTier | null): Promise<EntitlementSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/entitlement/dev-override'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tier }),
  });
  if (!res.ok) throw new Error(`dev override failed (${res.status}): ${await readError(res)}`);
  return (await res.json()) as EntitlementSnapshot;
}
