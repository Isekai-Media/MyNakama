import { daemonHttpUrl } from '../lib/daemon.ts';
import type { NakamaProfile } from '../lib/profile.ts';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

export type { ProfileSnapshotV2 };

async function profileRequest(init?: RequestInit): Promise<ProfileSnapshotV2> {
  const res = await fetch(daemonHttpUrl('/api/profile'), init);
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
  return (await res.json()) as ProfileSnapshotV2;
}

/** The profile, the choices, and each module's state. */
export function getProfile(signal?: AbortSignal): Promise<ProfileSnapshotV2> {
  return profileRequest({ signal });
}

/** Switch live: the daemon stops the leaving modules and starts the arriving ones. */
export function switchProfile(profile: NakamaProfile): Promise<ProfileSnapshotV2> {
  return profileRequest({
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profile }),
  });
}
