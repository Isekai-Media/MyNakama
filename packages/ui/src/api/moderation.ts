import { daemonHttpUrl } from '../lib/daemon.ts';
import type { SignedModeration } from '../lib/moderationSign.ts';
import type { ModerationStatus } from '@nakama/contracts/security';
import type { ModerationResult } from '@nakama/contracts/chat';
export type { ModerationStatus } from '@nakama/contracts/security';

export async function fetchModerationStatus(signal?: AbortSignal): Promise<ModerationStatus> {
  const response = await fetch(daemonHttpUrl('/api/moderation/status'), { signal });
  if (!response.ok) throw new Error('Moderation status unavailable');
  return response.json() as Promise<ModerationStatus>;
}

export async function submitModeration(signed: SignedModeration): Promise<ModerationResult> {
  const response = await fetch(daemonHttpUrl('/api/moderation/action'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(signed),
  });
  const body = await response.json() as { result?: ModerationResult };
  if (!body.result || !['queued', 'no-target', 'failed', 'unavailable', 'refused-gate'].includes(body.result)) {
    throw new Error('Moderation result unavailable');
  }
  return body.result;
}
