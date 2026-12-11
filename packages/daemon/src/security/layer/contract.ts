/**
 * The security layer's contract: the types every outside-input door uses, the per-channel config with its
 * reader, and the two pure rules the call sites import (who may address the companion, and who is
 * exempt from that). `check` is declared here as a type only; `security/layer/check.ts` implements it.
 *
 * The reader fails CLOSED. A value that is present but unreadable (a wrong type, an address outside the channel's
 * options, `null`, a block or channel that is not an object) reads as "nobody": the channel's narrowest existing
 * address (`FAIL_CLOSED_ADDRESS`) and the hold on (`FAIL_CLOSED_HOLD`). A key that was never written keeps today's
 * default (`DEFAULT_SECURITY_LAYER_CONFIG`), so a fresh install is unchanged. A malformed `maxChars` is the hard cap.
 * The reader is pure and names each fallback (`readSecurityLayerConfigWithFallbacks`); the composition logs it once.
 */
import { MAX_CHARS } from '../../stream/chat/promptGuard.js';
import { MAX_TIER_CHARS } from '../../stream/streamerBot/alertParser.js';
import { CONTROL_BODY_LIMIT_BYTES } from '../../server/controlBodyLimit.js';
import { type Address, type ChannelPolicy, type LayerChannel, type LayerDecision, type SecurityLayerConfig, SENDER_ROLES, type SenderRole } from '@nakama/contracts/security';
export { type Address, type ChannelPolicy, type DropReason, type HoldReason, LAYER_CHANNELS, type LayerChannel, type LayerDecision, type SecurityLayerConfig, SENDER_ROLES, type SenderRole } from '@nakama/contracts/security';

/**
 * The mic is the streamer's own channel, not chat, so chat's `MAX_CHARS` is not its cut. Two caps, two jobs:
 *
 * `MIC_PROMPT_MAX_CHARS` bounds what the brain is sent for one spoken line (the mic's hard cap; the streamer's own
 * limit in Settings can only lower it). About four minutes of unbroken speech, so a real sentence is never cut; a
 * stuck mic or a looping transcript is. It is applied twice: by the layer to the sanitised line, and by the turn's
 * formatter to the line AS SENT, after its `&`, `<` and `>` become entities (`untrustedData`, `cli/pty/inject.ts`). So
 * the sentence never takes more than this of the conversation paste's 12,000 characters
 * (`cli/providers/conversation/paste.ts`), whatever it holds; the rules and a worst-case stream context take under
 * 6,800 more. Pinned on the real prompt by `avatar/conversationMicWhole.test.ts`.
 */
export const MIC_PROMPT_MAX_CHARS = 4_000;
/**
 * The bytes of one converse request that are not the spoken text: the JSON keys and the Studio's voice override.
 */
export const MIC_BODY_ENVELOPE_BYTES = 1024;
/**
 * `MIC_RECORD_MAX_CHARS` bounds the SAVED line (`mic.sentence`, the memory file): the streamer's words are kept
 * whole. It is a bound against a runaway transcript only, far above any spoken sentence, and it is the longest line
 * the transport is sure to deliver: the control port's body limit, less the envelope, at three UTF-8 bytes a
 * character (the worst a UTF-16 unit costs). A longer request is refused by the server (413) before the route, so
 * nothing of it is saved; a line of one-byte characters can arrive longer than this and is cut here with "…".
 * Pinned against the production server by `server/avatarMicBodyLimit.test.ts`.
 */
export const MIC_RECORD_MAX_CHARS = Math.floor((CONTROL_BODY_LIMIT_BYTES - MIC_BODY_ENVELOPE_BYTES) / 3);

/** The hard caps, from the constants where they live: the chat sanitizer's cut, the alert label's drop, the mic's prompt cap. */
export const HARD_CAPS: Readonly<Record<LayerChannel, number>> = Object.freeze({
  chat: MAX_CHARS,
  command: MAX_CHARS,
  alert: MAX_TIER_CHARS,
  mic: MIC_PROMPT_MAX_CHARS,
});

/** The addresses each channel accepts: an alert has no chat sender; `subscribers` on the mic would silence the streamer. */
export const ADDRESS_OPTIONS: Readonly<Record<LayerChannel, readonly Address[]>> = Object.freeze({
  chat: Object.freeze(['everyone', 'subscribers', 'streamer'] as const),
  command: Object.freeze(['everyone', 'subscribers', 'streamer'] as const),
  alert: Object.freeze(['everyone'] as const),
  mic: Object.freeze(['everyone', 'streamer'] as const),
});

function defaultPolicy(ch: LayerChannel): ChannelPolicy {
  return Object.freeze({ address: 'everyone', maxChars: HARD_CAPS[ch], holdForReview: false });
}

/** Today's behaviour: everyone, today's caps, hold off. */
export const DEFAULT_SECURITY_LAYER_CONFIG: SecurityLayerConfig = Object.freeze({
  chat: defaultPolicy('chat'),
  command: defaultPolicy('command'),
  alert: defaultPolicy('alert'),
  mic: defaultPolicy('mic'),
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** An own property only, so a prototype key never answers. */
function own(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/**
 * "Nobody" without a new contract value: each channel's most restrictive address that already exists (the LAST of
 * its `ADDRESS_OPTIONS`, which run from widest to narrowest). Alert has only `everyone`; the forced hold closes it.
 */
export const FAIL_CLOSED_ADDRESS: Readonly<Record<LayerChannel, Address>> = Object.freeze({
  chat: ADDRESS_OPTIONS.chat[ADDRESS_OPTIONS.chat.length - 1]!,
  command: ADDRESS_OPTIONS.command[ADDRESS_OPTIONS.command.length - 1]!,
  alert: ADDRESS_OPTIONS.alert[ADDRESS_OPTIONS.alert.length - 1]!,
  mic: ADDRESS_OPTIONS.mic[ADDRESS_OPTIONS.mic.length - 1]!,
});

/** A malformed `holdForReview` holds: a line waits for the streamer, never reaches the brain on its own. */
const FAIL_CLOSED_HOLD = true;

/** One key that was present but unreadable and fell back closed. Key names and the reason only, never the value. */
export interface SecurityFallback {
  readonly channel: LayerChannel;
  readonly key: 'block' | 'channel' | 'address' | 'maxChars' | 'holdForReview';
  readonly reason: 'malformed';
}

function closedPolicy(ch: LayerChannel): ChannelPolicy {
  return Object.freeze({ address: FAIL_CLOSED_ADDRESS[ch], maxChars: HARD_CAPS[ch], holdForReview: FAIL_CLOSED_HOLD });
}

function readPolicy(ch: LayerChannel, raw: unknown, present: boolean, out: SecurityFallback[]): ChannelPolicy {
  const fallback = DEFAULT_SECURITY_LAYER_CONFIG[ch];
  // Missing is not malformed: a channel never written keeps today's defaults.
  if (!present) return fallback;
  if (!isRecord(raw)) {
    out.push({ channel: ch, key: 'channel', reason: 'malformed' });
    return closedPolicy(ch);
  }
  const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k);
  const address = own(raw, 'address');
  const maxChars = own(raw, 'maxChars');
  const hold = own(raw, 'holdForReview');
  const options: readonly unknown[] = ADDRESS_OPTIONS[ch];
  const addressOk = typeof address === 'string' && options.includes(address);
  if (has('address') && !addressOk) out.push({ channel: ch, key: 'address', reason: 'malformed' });
  // 0 never means unlimited: a non-integer, 0, negative or NaN falls back to the hard cap (already a limit).
  const capOk = Number.isSafeInteger(maxChars) && (maxChars as number) >= 1;
  if (has('maxChars') && !capOk) out.push({ channel: ch, key: 'maxChars', reason: 'malformed' });
  const holdOk = typeof hold === 'boolean';
  if (has('holdForReview') && !holdOk) out.push({ channel: ch, key: 'holdForReview', reason: 'malformed' });
  const addressBroken = has('address') && !addressOk;
  // A channel whose closed address still lets everyone in (alert) is closed by the hold instead.
  const holdForced = addressBroken && FAIL_CLOSED_ADDRESS[ch] === 'everyone';
  return Object.freeze({
    address: addressOk ? (address as Address) : addressBroken ? FAIL_CLOSED_ADDRESS[ch] : fallback.address,
    maxChars: capOk ? Math.min(maxChars as number, HARD_CAPS[ch]) : fallback.maxChars,
    holdForReview: holdForced ? FAIL_CLOSED_HOLD
      : holdOk ? (hold as boolean) : has('holdForReview') ? FAIL_CLOSED_HOLD : fallback.holdForReview,
  });
}

/**
 * Reads the stored `security` block and says which keys fell back. Missing (never written) keeps today's defaults;
 * present but unreadable fails CLOSED: the channel's narrowest address, hold on. A block that is present but not an
 * object closes every channel. Unknown channel keys are ignored (never iterated). Pure: the caller logs.
 */
export function readSecurityLayerConfigWithFallbacks(raw: unknown): { config: SecurityLayerConfig; fallbacks: readonly SecurityFallback[] } {
  const out: SecurityFallback[] = [];
  if (raw !== undefined && !isRecord(raw)) {
    for (const ch of ['chat', 'command', 'alert', 'mic'] as const) out.push({ channel: ch, key: 'block', reason: 'malformed' });
    return { config: Object.freeze({ chat: closedPolicy('chat'), command: closedPolicy('command'), alert: closedPolicy('alert'), mic: closedPolicy('mic') }), fallbacks: out };
  }
  const src = isRecord(raw) ? raw : {};
  const read = (ch: LayerChannel) => readPolicy(ch, own(src, ch), Object.prototype.hasOwnProperty.call(src, ch), out);
  return { config: Object.freeze({ chat: read('chat'), command: read('command'), alert: read('alert'), mic: read('mic') }), fallbacks: out };
}

/** The config alone, failing closed as above. */
export function readSecurityLayerConfig(raw: unknown): SecurityLayerConfig {
  return readSecurityLayerConfigWithFallbacks(raw).config;
}

/** A value from the fixed set, else `unknown` (the lowest trust). Never a lookup keyed by the raw string. */
export function toSenderRole(raw: unknown): SenderRole {
  return typeof raw === 'string' && (SENDER_ROLES as readonly string[]).includes(raw) ? (raw as SenderRole) : 'unknown';
}

/**
 * The role rule. An absent or unknown role is the lowest trust: allowed under `everyone`, refused
 * under `subscribers` and `streamer`. The streamer is the `streamer` role the parser read from the
 * payload (a platform role or id), never a display name; this function takes no name.
 */
export function roleAllows(address: Address, role: SenderRole | undefined): boolean {
  if (address === 'everyone') return true;
  switch (role) {
    case 'streamer':
      return true;
    case 'moderator':
    case 'subscriber':
      return address === 'subscribers';
    default:
      return false;
  }
}

/**
 * The test exemption. `test: true` is NOT a bypass: only the self-check viewer (`canary.owns`,
 * `stream/chat/dispatcher.ts`) is exempt from the address rule, and only when the flag is literally `true`.
 */
export function isAddressExempt(sender: { readonly isSelfCheck?: boolean; readonly test?: boolean }): boolean {
  return sender.isSelfCheck === true;
}

/** The address decision a call site applies: the self-check exemption, then the role rule. */
export function addressDecision(
  address: Address,
  sender: { readonly role?: SenderRole; readonly isSelfCheck?: boolean; readonly test?: boolean },
): { kind: 'allow' } | { kind: 'drop'; reason: 'sender_not_allowed' } {
  if (isAddressExempt(sender) || roleAllows(address, sender.role)) return { kind: 'allow' };
  return { kind: 'drop', reason: 'sender_not_allowed' };
}

/** The sender as the layer sees it. No name field: a name never decides trust. */
interface LayerSender {
  readonly role: SenderRole;
  /** The platform user id, for a future streamer-id match. */
  readonly id?: string;
  /** Set only from `canary.owns`. */
  readonly isSelfCheck?: boolean;
}

export interface LayerInput {
  readonly channel: LayerChannel;
  readonly text: string;
  readonly sender: LayerSender;
  /** The persona's `activeMarkers()`: the layer sanitizes WITH them, so the custom-marker fix cannot regress. */
  readonly markers: readonly string[];
}

/** The layer's one entry point. Declared here; implemented in `security/layer/check.ts`. */
export type LayerCheck = (input: LayerInput, config: SecurityLayerConfig) => LayerDecision;
