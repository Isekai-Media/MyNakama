/**
 * The security layer's vocabulary: who may address the companion on which channel, what was dropped or held,
 * and the moderation actions a streamer can take.
 */
import { LOGIN_SHAPE, MESSAGE_ID_SHAPE, YOUTUBE_ID_SHAPE } from './chat.js';

/** The doors that decide (Threat Model rows 1, 3, 4 and 7). */
export const LAYER_CHANNELS = ['chat', 'command', 'alert', 'mic'] as const;
export type LayerChannel = (typeof LAYER_CHANNELS)[number];
/** Who may address the companion on a channel. `followers` is NOT here: no payload carries it. */
export type Address = 'everyone' | 'subscribers' | 'streamer';
/** The sender's role, mapped by the parser from boolean or fixed-set payload fields only. */
export const SENDER_ROLES = ['streamer', 'moderator', 'subscriber', 'viewer', 'unknown'] as const;
export type SenderRole = (typeof SENDER_ROLES)[number];
/** The trust and noise decisions. Timing (cooldowns, busy, readiness, the watcher's budget) stays in the dispatcher. */
export type DropReason =
  | 'sender_not_allowed'
  | 'too_long'
  | 'blocked_unsafe'
  | 'bot_sender'
  | 'own_echo'
  | 'duplicate'
  | 'ignored_sender'
  | 'ignored_prefix';
export type HoldReason = 'held_for_review';
/** `text` is the sanitized text the caller may use; a dropped line carries none. */
export type LayerDecision =
  | { kind: 'allow'; text: string }
  | { kind: 'hold'; reason: HoldReason; text: string }
  | { kind: 'drop'; reason: DropReason };
export interface ChannelPolicy {
  readonly address: Address;
  /** Lower-only against `HARD_CAPS`; an integer of at least 1. */
  readonly maxChars: number;
  readonly holdForReview: boolean;
}
export type SecurityLayerConfig = Readonly<Record<LayerChannel, ChannelPolicy>>;

export interface LayerLogEntry {
  readonly id: string;
  readonly at: number;
  readonly channel: LayerChannel;
  readonly kind: LayerDecision['kind'];
  readonly reason?: DropReason | HoldReason;
  /** The sanitized text, Markdown-safe. Never the raw line. */
  readonly text: string;
  /** A hold's end, once the streamer acted (absent while it waits). */
  readonly resolved?: 'released' | 'discarded';
}
export interface HeldLine extends LayerLogEntry {
  readonly kind: 'hold';
}

type TargetField = 'targetId' | 'targetName' | 'messageId' | 'broadcastId';
/** One value an action needs: the request field it comes from, the arg it goes out as, and its exact shape. */
interface Target {
  field: TargetField;
  arg: string;
  shape: RegExp;
}
const LOGIN: Target = { field: 'targetName', arg: 'targetLogin', shape: LOGIN_SHAPE };
export const MESSAGE: Target = { field: 'messageId', arg: 'messageId', shape: MESSAGE_ID_SHAPE };
const YOUTUBE_USER: Target = { field: 'targetId', arg: 'targetUserId', shape: YOUTUBE_ID_SHAPE };
const YOUTUBE_BROADCAST: Target = { field: 'broadcastId', arg: 'broadcastId', shape: YOUTUBE_ID_SHAPE };
export interface ActionRow {
  name: string;
  targets: readonly Target[];
  /** Needs a duration from the fixed list, sent as `durationSec`. */
  timed?: true;
  /** Needs the second click, signed into the request. */
  confirmed?: true;
}
/** Twitch and Kick act on a login, YouTube on a user id and a broadcast id. */
export const MODERATION_ACTIONS = {
  twitch: {
    'delete-message': { name: 'Nakama Twitch Delete Message', targets: [MESSAGE] },
    timeout: { name: 'Nakama Twitch Timeout', targets: [LOGIN], timed: true },
    ban: { name: 'Nakama Twitch Ban', targets: [LOGIN], confirmed: true },
  },
  kick: {
    'delete-message': { name: 'Nakama Kick Delete Message', targets: [MESSAGE] },
    timeout: { name: 'Nakama Kick Timeout', targets: [LOGIN], timed: true },
    ban: { name: 'Nakama Kick Ban', targets: [LOGIN], confirmed: true },
  },
  youtube: {
    timeout: { name: 'Nakama YouTube Timeout', targets: [YOUTUBE_USER, YOUTUBE_BROADCAST], timed: true },
    ban: { name: 'Nakama YouTube Ban', targets: [YOUTUBE_USER, YOUTUBE_BROADCAST], confirmed: true },
  },
} as const satisfies Record<string, Record<string, ActionRow>>;
export type ModerationPlatform = keyof typeof MODERATION_ACTIONS;
export type ModerationAction = { [P in ModerationPlatform]: keyof (typeof MODERATION_ACTIONS)[P] }[ModerationPlatform];

export interface ActionAvailability {
  known: boolean;
  available: Partial<Record<ModerationPlatform, ModerationAction[]>>;
}
export interface ModerationStatus extends ActionAvailability {
  enabled: boolean;
  auditDown: boolean;
  unprovenAttempts: number;
}

export interface ModerationProof {
  nonce: string;
  expiresAt: number;
  sig: string;
}
