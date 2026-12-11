import { randomUUID } from 'node:crypto';
import type { ChatEvent, ChatPlatform } from '../chat/types.js';
import { sanitizeChatInput } from '../chat/promptGuard.js';
import type { SbEventMessage } from './types.js';
import type { SenderRole } from '../../security/layer/contract.js';
import { LOGIN_SHAPE, YOUTUBE_ID_SHAPE } from '../chat/types.js';
export { YOUTUBE_ID_SHAPE } from '../chat/types.js';

const MAX_IDENTITY_CHARS = 100;

/** Shared ingress bound for chat identities and alert users, including captions. */
export function normalizeInboundIdentity(text: string): string {
  return sanitizeChatInput(text, undefined, { name: true }).slice(0, MAX_IDENTITY_CHARS);
}

const PLATFORM_MAP: Record<string, ChatPlatform> = {
  twitch: 'twitch',
  youtube: 'youtube',
  kick: 'kick',
};

/**
 * Normalize an SB event payload into our ChatEvent shape. Returns null when
 * the event isn't a chat message we care about (action triggers, follows,
 * subscribes, etc.).
 *
 * SB's per-platform shapes vary in field names ("user" vs "message.user",
 * "msgId" vs "id"). This parser is intentionally tolerant — it looks for
 * common locations and falls back to the raw payload for anything missing.
 */
export function parseChatEvent(raw: SbEventMessage): ChatEvent | null {
  const source = (raw.event?.source ?? '').toLowerCase();
  const type = (raw.event?.type ?? '').toLowerCase();
  const platform = PLATFORM_MAP[source] ?? 'unknown';

  if (platform === 'unknown') return null;
  if (!isChatType(platform, type)) return null;

  const data = raw.data ?? {};
  const messageRecord = (data.message ?? data) as Record<string, unknown>;
  const userRecord =
    (messageRecord.user as Record<string, unknown> | undefined) ??
    (data.user as Record<string, unknown> | undefined) ??
    {};

  const username = firstString(
    userRecord.login,
    messageRecord.username,
    messageRecord.name,
    userRecord.name,
    userRecord.username,
  ) ?? 'unknown';

  const displayName =
    firstString(
      messageRecord.displayName,
      userRecord.displayName,
      userRecord.display,
      messageRecord.username,
      userRecord.name,
    ) ?? username;

  const message =
    firstString(messageRecord.message, data.message, messageRecord.text, data.text) ?? '';
  if (!message) return null;

  const ts = parseTimestamp(raw.timeStamp) ?? Date.now();
  const msgId = firstString(data.messageId, messageRecord.msgId, messageRecord.id, data.msgId, data.id);
  const normalizedUsername = normalizeInboundIdentity(username.toLowerCase()) || 'unknown';
  const realLogin = typeof userRecord.login === 'string' && LOGIN_SHAPE.test(userRecord.login)
    && userRecord.login.toLowerCase() === normalizedUsername;

  return {
    id: msgId ?? randomUUID(),
    ts,
    platform,
    channel: firstString(messageRecord.channel, data.channel, data.broadcasterUserLogin),
    userId: firstString(messageRecord.userId, userRecord.id, data.userId),
    username: normalizedUsername,
    realLogin,
    displayName: normalizeInboundIdentity(displayName) || 'unknown',
    message: String(message),
    msgId,
    broadcastId: platform === 'youtube' ? youtubeBroadcastId(data) : undefined,
    color: firstString(messageRecord.color, userRecord.color),
    isBot: deriveIsBot(messageRecord, userRecord),
    senderRole: deriveSenderRole(platform, userRecord),
    raw,
  };
}

/** A stream going live or ending on one platform. It carries nothing from the frame's payload. */
export interface StreamSignal {
  kind: 'online' | 'offline';
  platform: Exclude<ChatPlatform, 'unknown'>;
  /** Epoch ms: the frame's own time, else the clock. */
  ts: number;
}

/** Streamer.bot 1.0.7's stream start and stop names per source (read from the install: see streamSignal.test.ts). */
export const STREAM_EVENT_NAMES = {
  Twitch: { online: 'StreamOnline', offline: 'StreamOffline' },
  YouTube: { online: 'BroadcastStarted', offline: 'BroadcastEnded' },
  Kick: { online: 'StreamOnline', offline: 'StreamOffline' },
} as const;

/** A stream start or stop, or null for every other frame. The payload is not read: its shape is unknown. */
export function parseStreamSignal(raw: SbEventMessage): StreamSignal | null {
  const source = (raw.event?.source ?? '').toLowerCase();
  const type = (raw.event?.type ?? '').toLowerCase();
  const entry = Object.entries(STREAM_EVENT_NAMES).find(([name]) => name.toLowerCase() === source);
  if (!entry) return null;
  const names = entry[1];
  const kind = type === names.online.toLowerCase() ? 'online' : type === names.offline.toLowerCase() ? 'offline' : null;
  if (!kind) return null;
  return { kind, platform: PLATFORM_MAP[source] as StreamSignal['platform'], ts: parseTimestamp(raw.timeStamp) ?? Date.now() };
}

/** The live broadcast this YouTube line belongs to, or undefined when it doesn't have an id's shape. */
function youtubeBroadcastId(data: Record<string, unknown>): string | undefined {
  const id = (data.broadcast as Record<string, unknown> | null | undefined)?.id;
  return typeof id === 'string' && YOUTUBE_ID_SHAPE.test(id) ? id : undefined;
}

/** Streamer.bot's numeric user role on Twitch and Kick (the broadcaster badge rides with 4). */
const SB_ROLE_VIEWER = 1;
const SB_ROLE_VIP = 2;
const SB_ROLE_MODERATOR = 3;
const SB_ROLE_BROADCASTER = 4;

/**
 * The sender's role from integer and boolean payload fields only: a string, a fraction, an
 * out-of-range number or a missing field is never trusted (`unknown`, the lowest trust), and no
 * name or id is compared. Twitch/Kick: `role` + `subscribed` / `isSubscribed`; YouTube:
 * `isOwner` / `isModerator` / `isSponsor`.
 */
function deriveSenderRole(platform: ChatPlatform, user: Record<string, unknown>): SenderRole {
  if (platform === 'youtube') {
    const { isOwner, isModerator, isSponsor } = user;
    if (isOwner === true) return 'streamer';
    if (isModerator === true) return 'moderator';
    if (isSponsor === true) return 'subscriber';
    const allFlags = [isOwner, isModerator, isSponsor].every((f) => typeof f === 'boolean');
    return allFlags ? 'viewer' : 'unknown';
  }
  const role = Number.isInteger(user.role) ? (user.role as number) : undefined;
  const subscribed = platform === 'kick' ? user.isSubscribed : user.subscribed;
  if (role === SB_ROLE_BROADCASTER) return 'streamer';
  if (role === SB_ROLE_MODERATOR) return 'moderator';
  if (subscribed === true && (role === undefined || role === SB_ROLE_VIEWER || role === SB_ROLE_VIP)) return 'subscriber';
  if (role === SB_ROLE_VIEWER || role === SB_ROLE_VIP) return 'viewer';
  if (role === undefined && subscribed === false) return 'viewer';
  return 'unknown';
}

function isChatType(platform: ChatPlatform, type: string): boolean {
  if (platform === 'twitch' || platform === 'kick') return type === 'chatmessage';
  if (platform === 'youtube') return type === 'message' || type === 'chatmessage';
  return false;
}

function firstString(...vals: unknown[]): string | undefined {
  for (const v of vals) {
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return undefined;
}

function parseTimestamp(input: string | undefined): number | undefined {
  if (!input) return undefined;
  const ms = Date.parse(input);
  return Number.isFinite(ms) ? ms : undefined;
}

function deriveIsBot(
  msg: Record<string, unknown>,
  user: Record<string, unknown>,
): boolean | undefined {
  if (typeof msg.isBot === 'boolean') return msg.isBot;
  if (typeof user.isBot === 'boolean') return user.isBot;
  return undefined;
}
