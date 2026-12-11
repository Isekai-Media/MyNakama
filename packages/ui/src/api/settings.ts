import { daemonHttpUrl } from '../lib/daemon.ts';
import type { CompanionLive, PublicSettings, SettingsPatch } from '@nakama/contracts/settings';

/** The settings as the daemon serves them: everything but the Streamer.bot password, which is only ever "set" or not. */
export type NakamaSettings = PublicSettings;
export type SettingsCooldowns = NakamaSettings['defaultCooldowns'];

export type SbState = 'connected' | 'disconnected' | 'reconnecting';

export interface SettingsSnapshot {
  settings: NakamaSettings;
  botUsernames: { configured: string[]; learned: string[] };
  sbState: SbState;
  /** What the companion is in right now (energy display syncs); absent from an older daemon. */
  live?: CompanionLive;
}

export type { SettingsPatch } from '@nakama/contracts/settings';

export async function getSettings(signal?: AbortSignal): Promise<SettingsSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/settings'), { signal });
  if (!res.ok) throw new Error(`get settings ${res.status}`);
  return (await res.json()) as SettingsSnapshot;
}

export async function updateSettings(patch: SettingsPatch): Promise<SettingsSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/settings'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      detail = body.message ?? body.error ?? detail;
    } catch {
      /* ignore */
    }
    throw new Error(`update settings failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as SettingsSnapshot;
}

/** Settings → Reset: the five first-screen settings back to their defaults; memories are kept. */
export async function resetCompanionPrefs(): Promise<SettingsSnapshot & { memoriesKept: boolean }> {
  const res = await fetch(daemonHttpUrl('/api/settings/companion/reset'), { method: 'POST' });
  if (!res.ok) throw new Error(`reset failed (${res.status})`);
  return (await res.json()) as SettingsSnapshot & { memoriesKept: boolean };
}
