/**
 * Chat lines as the daemon reads them from the platforms, and the record of moderation actions taken on them.
 */
import type { SenderRole } from './security.js';

export type ModerationRefusal =
  | 'moderation_off'
  | 'no_proof'
  | 'bad_signature'
  | 'expired'
  | 'replayed'
  | 'action_not_allowed'
  | 'not_confirmed'
  | 'rate_limited'
  | 'bad_request'
  | 'failed';
/** `queued`, because that is all Streamer.bot's ok means. */
export type ModerationResult = 'queued' | 'refused-gate' | 'unavailable' | 'no-target' | 'failed';
/** One line per attempt, executed or refused. Never a proof, a secret, a request's reason or message text. */
export interface ModerationLogEntry {
  at: number;
  /** `executed` means handed to Streamer.bot and accepted: `result` says what that is worth. */
  outcome: 'executed' | 'refused' | 'failed';
  reason?: ModerationRefusal;
  result: ModerationResult;
  /** Derived, never read from the request: `shell-signed` only with a valid, unspent proof. */
  actor: 'shell-signed' | 'unproven';
  /** Sanitized for this log, so these name what was asked for, not necessarily what was sent. */
  action: string;
  platform: string;
  targetId: string;
  targetName: string;
  durationSec?: number;
  /** A delete's message id, only when it has its exact shape. Never the message's text. */
  messageId?: string;
}
/** On the bus only for a shell-signed request (`security/moderation/logSink.ts`), not proof of a gesture. */
export interface ModerationActionEvent {
  type: 'moderation.action';
  entry: ModerationLogEntry;
}

/** Browser-safe identity contract. Values used for moderation are checked exactly, never normalized. */
export const LOGIN_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
export const YOUTUBE_ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
export const MESSAGE_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TIMEOUT_DURATIONS_SEC: readonly number[] = [60, 600, 3600, 86400];
export type ChatPlatform = 'twitch' | 'youtube' | 'kick' | 'unknown';
/** A mark on a line. Daemon-computed, never read from viewer text. */
export type ChatEventFlag = 'bare-link' | 'repeated' | 'first-time';
export interface ChatEvent {
  /** Stable Nakama id — uuid-ish derived from platform+msgId or generated. */
  id: string;
  /** Millisecond epoch. */
  ts: number;
  platform: ChatPlatform;
  /** Channel/broadcaster id when SB provides it. */
  channel?: string;
  /** Platform user id (numeric / string depending on platform). */
  userId?: string;
  /** Lowercased login / handle. */
  username: string;
  /** Parser witnessed an exact ASCII source login; absent/false never authorizes a login target. */
  realLogin?: boolean;
  /** Display name (case + emoji preserved) — falls back to username. */
  displayName: string;
  /** The message body. */
  message: string;
  /** Source-provided message id when available (Twitch msg-id, YT id, …). */
  msgId?: string;
  /** YouTube only: the live broadcast's id, which its moderation actions need. Set at the parser. */
  broadcastId?: string;
  /** Hex colour the platform attached, if any (Twitch user colour, etc.). */
  color?: string;
  /** True for bot/mod/broadcaster/etc — surfaced for UI badging later. */
  isBot?: boolean;
  /** Daemon-computed marks; absent means none. Nothing sets them yet. */
  flags?: readonly ChatEventFlag[];
  /** The sender's role, mapped by the parser from integer or boolean payload fields only (never a
   *  name, never a free string). Absent means `unknown`, the lowest trust (security layer). */
  senderRole?: SenderRole;
  /** Raw SB event payload — kept for forensics; the UI never relies on it. */
  raw?: unknown;
  /**
   * Synthetic event from the "Test persona" flow. The dispatcher drafts a
   * reply (so the tester sees it) but does NOT post to Streamer.bot, and
   * skips viewer-memory writes — so testing never spams real chat or
   * pollutes viewer records.
   */
  test?: boolean;
}
