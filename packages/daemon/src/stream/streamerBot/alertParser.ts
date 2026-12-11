import type { AlertEvent } from '../../core/events.js';
import type { SbEventMessage } from './types.js';
import { normalizeInboundIdentity } from './parser.js';
import { isSystemManipulationAttempt, sanitizeChatInput } from '../chat/promptGuard.js';

/**
 * Best-effort mapping of Streamer.bot non-chat events (follow/sub/raid/cheer/…)
 * into our `AlertEvent`. SB's per-platform event shapes vary, so this is
 * intentionally tolerant and logs misses upstream. Validate against real
 * captured events and extend the maps as needed (architecture §13).
 */
const TYPE_MAP: Record<string, string> = {
  // Twitch
  follow: 'follow',
  sub: 'sub',
  subscribe: 'sub',
  resub: 'resub',
  giftsub: 'giftsub',
  giftbomb: 'giftsub',
  communitygiftsubscription: 'giftsub',
  raid: 'raid',
  cheer: 'cheer',
  bits: 'cheer',
  // YouTube
  newsubscriber: 'follow',
  newsponsor: 'member',
  membermilestone: 'resub',
  membershipgift: 'giftsub',
  superchat: 'superchat',
  supersticker: 'superchat',
  // Kick
  subscription: 'sub',
  resubscription: 'resub',
  giftsubscription: 'giftsub',
  massgiftsubscription: 'giftsub',
  // No published payload schema yet, so no field is read as the Kicks amount: see alertNewEvents.test.ts.
  kicksgifted: 'kicks',
};

const PLATFORMS = new Set(['twitch', 'youtube', 'kick']);

export function parseAlertEvent(raw: SbEventMessage): AlertEvent | null {
  const source = (raw.event?.source ?? '').toLowerCase();
  const type = (raw.event?.type ?? '').toLowerCase();
  const kind = TYPE_MAP[type];
  if (!kind) return null;

  const platform = (PLATFORMS.has(source) ? source : 'unknown') as AlertEvent['platform'];
  const data = (raw.data ?? {}) as Record<string, unknown>;
  const userRecord = (data.user as Record<string, unknown> | undefined) ?? {};

  const user =
    firstString(
      data.displayName,
      data.userName,
      data.user_name,
      data.from,
      data.username,
      userRecord.displayName,
      userRecord.name,
      userRecord.login,
    ) ?? 'someone';

  // F-SEC-5: amount and tier reach the caption and the spoken line, so neither is ever an outside string. `message`
  // is the one outside string, and it reaches only the event turn, fenced there as data.
  const params: Record<string, unknown> = {};
  const amount = firstAmount(
    data.viewers, data.viewerCount, data.bits, data.amount, data.months, data.cumulativeMonths, data.total,
  );
  if (amount !== undefined) params.amount = amount;
  // A milestone's level is its tier. NewSponsor also has `levelName` but stays without one: with no
  // number on it, a tier would become its spoken `{count}` (brain.ts renderLine).
  const tier = tierLabel(data.tier ?? data.subTier ?? (type === 'membermilestone' ? data.levelName : undefined));
  if (tier !== undefined) params.tier = tier;
  // The one outside string: the viewer's own words, raw. The event turn (avatar/brainTurns.ts) fences and cuts it.
  const message = viewerMessage(type, data);
  if (message !== undefined) params.message = message;

  return {
    type: 'alert',
    kind,
    platform,
    user: normalizeInboundIdentity(user) || 'someone',
    params: Object.keys(params).length ? params : undefined,
    ts: parseTs(raw.timeStamp) ?? Date.now(),
  };
}

/**
 * Where a viewer's own words sit, per Streamer.bot event type (lower-cased), read in order. Only these types carry one;
 * every other type never reads a message, even a stray field. Sources: docs.streamer.bot/api/websocket/events
 * (1.0 schemas) and Streamerbot/client `ws/types/events/twitch.types.ts` (the pre-1.0 flat shapes).
 * - Twitch `Cheer`: `text` (1.0, cheermotes included, as typed), `message` (pre-1.0).
 * - Twitch `ReSub`: `text` (1.0), `message` (pre-1.0). Never `systemMessage` (Twitch's own words).
 * - Twitch `Sub`: `message` (pre-1.0 only; the 1.0 schema has no viewer text).
 * - YouTube `SuperChat`, `MemberMileStone`: `message`.
 * No field: Twitch GiftSub/GiftBomb, YouTube SuperSticker/NewSponsor/MembershipGift, every Kick sub kind (1.0 schemas),
 * and Kick KicksGifted (no published schema).
 */
const MESSAGE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  cheer: ['text', 'message'],
  resub: ['text', 'message'],
  sub: ['message'],
  superchat: ['message'],
  membermilestone: ['message'],
};

/** The first listed field that is a string with something besides whitespace, as-is; else undefined. */
function viewerMessage(type: string, data: Record<string, unknown>): string | undefined {
  for (const field of MESSAGE_FIELDS[type] ?? []) {
    const v = Object.prototype.hasOwnProperty.call(data, field) ? data[field] : undefined;
    if (typeof v === 'string' && v.trim().length > 0) return v;
  }
  return undefined;
}

/** A numeric string longer than this is not a count or a currency amount. */
const MAX_AMOUNT_TEXT_CHARS = 32;
/** Plain decimal only: no sign, exponent, hex or units. */
const AMOUNT_TEXT_RE = /^\d+(?:\.\d+)?$/;
/** A free-text tier (a YouTube membership level) longer than this is dropped, never cut. */
export const MAX_TIER_CHARS = 24;
/** Letters, digits, spaces and a few name punctuation marks; no brackets, markup or path characters. */
const TIER_TEXT_RE = /^[\p{L}\p{N}][\p{L}\p{N} '&+._-]*$/u;
/** Twitch's tier values, keyed lower-case, mapped to the canonical label. */
const KNOWN_TIERS: Record<string, string> = { '1000': '1000', '2000': '2000', '3000': '3000', prime: 'prime' };

/** The first candidate that is a finite, non-negative number (a numeric string is parsed); else undefined. */
function firstAmount(...vals: unknown[]): number | undefined {
  for (const v of vals) {
    const n = amountValue(v);
    if (n !== undefined) return n;
  }
  return undefined;
}

function amountValue(v: unknown): number | undefined {
  let n: number | undefined;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const t = v.trim();
    if (t.length <= MAX_AMOUNT_TEXT_CHARS && AMOUNT_TEXT_RE.test(t)) n = Number(t);
  }
  return n !== undefined && Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** A known tier's canonical label, or a short clean label the chat sanitizer leaves unchanged; else undefined. */
function tierLabel(v: unknown): string | undefined {
  let raw: string;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) raw = String(v);
  else if (typeof v === 'string') raw = v.trim();
  else return undefined;
  const known = KNOWN_TIERS[raw.toLowerCase()];
  if (known) return known;
  if (raw.length === 0 || raw.length > MAX_TIER_CHARS) return undefined;
  // A label the sanitizer had to change (a line break, a marker, a role bracket) is not a label.
  if (sanitizeChatInput(raw, undefined, { name: true }) !== raw) return undefined;
  if (!TIER_TEXT_RE.test(raw) || isSystemManipulationAttempt(raw)) return undefined;
  return raw;
}

function firstString(...vals: unknown[]): string | undefined {
  for (const v of vals) if (typeof v === 'string' && v.length > 0) return v;
  return undefined;
}

function parseTs(input: string | undefined): number | undefined {
  if (!input) return undefined;
  const ms = Date.parse(input);
  return Number.isFinite(ms) ? ms : undefined;
}
