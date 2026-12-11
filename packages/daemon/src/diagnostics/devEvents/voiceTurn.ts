import type { DevEventCode } from '@nakama/contracts/devEvents';
import { POOL_NOT_READY_PREFIX, POOL_NO_PERSONA_ERROR, POOL_REPLY_TIMEOUT_ERROR } from '../../avatar/cliPool.js';
import { STILL_LOADING_PREFIX } from '../../avatar/conversation.js';
import type { DevEventSink } from './hub.js';
import type { VoiceInTraces } from './voiceInTraces.js';
import type { SayTraces } from './voiceOut.js';

/** The voice-in dev events of the spoken-turn route (`POST /api/avatar/converse`); absent = the flag is off. */
/** `says` ties each reply line to the turn's trace for the voice-out events (`voiceOut.ts`); absent = voice in only. */
export interface VoiceTurnDev { sink: DevEventSink; traces: VoiceInTraces; says?: SayTraces }

/**
 * A failed turn's named cause, read from the refusal lines the turn already returns: the conversation's loading
 * refusal (`STILL_LOADING_PREFIX`) and the pool's (`POOL_NO_PERSONA_ERROR`, `POOL_NOT_READY_PREFIX`,
 * `POOL_REPLY_TIMEOUT_ERROR`), each exported by the file that returns it. An unknown line is `TURN_FAILED` alone.
 */
export function turnFailureCodes(error: string | undefined): DevEventCode[] {
  const line = error ?? '';
  if (line.startsWith(STILL_LOADING_PREFIX)) return ['PERSONA_LOADING'];
  if (line.includes(POOL_NO_PERSONA_ERROR)) return ['POOL_NO_PERSONA', 'TURN_FAILED'];
  if (line.startsWith(POOL_NOT_READY_PREFIX)) return ['POOL_CLI_NOT_READY', 'TURN_FAILED'];
  if (line.includes(POOL_REPLY_TIMEOUT_ERROR)) return ['POOL_REPLY_TIMEOUT', 'TURN_FAILED'];
  return ['TURN_FAILED'];
}

/** The events of one settled turn: an answer or a silence lights the pool and the conversation green. */
export function turnOutcomeCodes(result: { ok: boolean; reply?: string; error?: string } | null): DevEventCode[] {
  if (result?.ok) return ['POOL_ANSWERED', result.reply ? 'TURN_ANSWERED' : 'TURN_SILENT'];
  return turnFailureCodes(result?.error);
}
