import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './daemon.ts';
import type { ModerationAction, ModerationPlatform } from '@nakama/contracts/security';
import type { ModerationProof } from '@nakama/contracts/security';

export interface ModerationRequest {
  action: ModerationAction;
  platform: ModerationPlatform;
  targetId?: string;
  targetName?: string;
  durationSec?: number;
  confirmed?: boolean;
  reason?: string;
  messageId?: string;
  broadcastId?: string;
}

export interface SignedModeration {
  request: Readonly<ModerationRequest>;
  proof: ModerationProof;
}

const used = new WeakSet<Event>();

/** Pass the native event from the control, synchronously in its handler (React: nativeEvent).
 * This guards the cooperating control only. Code in an authorized webview can bypass it and invoke
 * Rust directly; no renderer-supplied boolean is treated as native gesture attestation.
 */
function consume(event: Event): void {
  if (!isTauri()) throw new Error('Moderation requires the desktop shell');
  const pointer = event.type === 'click' && (event as MouseEvent).button === 0;
  const key = event as KeyboardEvent;
  const keyboard = event.type === 'keydown' && (key.key === 'Enter' || key.key === ' ') && !key.repeat;
  if (!event.isTrusted || !(pointer || keyboard)) throw new Error('Moderation requires a trusted activation');
  if (used.has(event)) throw new Error('Activation already used');
  used.add(event);
}

function snapshot(request: ModerationRequest): Readonly<ModerationRequest> {
  // Detach the exact primitive request before an async invoke; callers post this returned snapshot.
  return Object.freeze(JSON.parse(JSON.stringify(request)) as ModerationRequest);
}

async function sign(request: Readonly<ModerationRequest>): Promise<SignedModeration> {
  const proof = await invoke<ModerationProof>('sign_moderation', { request });
  return { request, proof };
}

export async function signModerationClick(event: Event, request: ModerationRequest): Promise<SignedModeration> {
  consume(event);
  if (request.action === 'ban') throw new Error('Ban requires a separate confirmation');
  return sign(snapshot(request));
}

/** The first trusted activation captures the target; a distinct confirmation activation signs it once. */
export function prepareModerationBan(event: Event, request: ModerationRequest): (confirm: Event) => Promise<SignedModeration> {
  consume(event);
  if (request.action !== 'ban') throw new Error('Expected a ban');
  const frozen = snapshot({ ...request, confirmed: true });
  let spent = false;
  return async confirm => {
    if (spent) throw new Error('Confirmation already used');
    consume(confirm);
    spent = true;
    return sign(frozen);
  };
}
