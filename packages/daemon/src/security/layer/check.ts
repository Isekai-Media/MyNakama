/**
 * The security layer's check (B1): one decision per outside line, in the node's stage order.
 *   1. identify   the channel's policy (re-read, so a forged config is still clamped) and the role
 *   2. normalise + sanitize   `sanitizeChatInput` WITH the persona's markers (never re-implemented)
 *   3. cap        lower only, after the sanitizer (whose own hard cut stays the default; the mic's is
 *                 `MIC_PROMPT_MAX_CHARS`, not chat's); an alert label over its cap is dropped, never cut
 *   4. noise      the persona's ignore filters (chat only; the self-check is exempt, as today)
 *   5. address    `addressDecision` (an absent role is the lowest trust; `test` is no bypass)
 *   6. tripwire   `isSystemManipulationAttempt` or `isInstructionHijack` on the text and the names (chat and
 *                 command only); the hijack reading is the gate's alone, the tripwire's other callers keep theirs
 *   7. hold       the streamer's review switch; an unsafe or refused line is dropped, never held
 * The line-level noise (bot account, own echo, duplicate id) is `screenLine`: the dispatcher owns
 * that state, the layer owns the decision and its order. Timing (cooldowns, busy, readiness, the
 * watcher's budget) is NOT here; it stays in the dispatcher. Docs: docs/stream/README.md.
 */
import { cutWhole, isInstructionHijack, isSystemManipulationAttempt, sanitizeChatInput } from '../../stream/chat/promptGuard.js';
import { ignoredBy } from '../../stream/chat/filter.js';
import { CHAT_RECORD_ALERT_MAX_CHARS } from '@nakama/contracts/chatRecord';
import {
  HARD_CAPS,
  MIC_RECORD_MAX_CHARS,
  addressDecision,
  readSecurityLayerConfig,
  toSenderRole,
  type DropReason,
  type LayerCheck,
  type LayerChannel,
  type LayerDecision,
  type LayerInput,
  type SecurityLayerConfig,
} from './contract.js';

declare const sanitizedBrand: unique symbol;
/** Text that came out of the layer's sanitize stage. Only this module makes one; the log takes no other. */
type SanitizedText = string & { readonly [sanitizedBrand]: true };

/** The channels whose outside text the tripwire reads today (the mic and alerts have none). */
const TRIPWIRE_CHANNELS: ReadonlySet<LayerChannel> = new Set<LayerChannel>(['chat', 'command']);

export interface LayerCheckInput extends LayerInput {
  /** Today's line-level noise checks skip test events; the address rule does NOT. */
  readonly test?: boolean;
  /** Other outside text the tripwire reads (the username, the display name). Never used for trust. */
  readonly names?: readonly string[];
  /** The persona's ignore filters; read on the chat channel only. */
  readonly ignore?: { readonly username: string; readonly senders: readonly string[]; readonly prefixes: readonly string[] };
}

/** A decision plus the sanitized text, which the log keeps even for a drop. */
export interface LayerEvaluation {
  readonly decision: LayerDecision;
  readonly text: SanitizedText;
}

/** Sanitized text for a log line a call site describes itself (an alert's kind, user and label). */
export function sanitizeText(text: string, markers: readonly string[] = []): SanitizedText {
  return sanitize(text, markers);
}

/** The streamer's spoken line as it is SAVED: the same sanitizer, cut only at the record's own cap, never the prompt's. */
export function sanitizeMicRecord(text: string, markers: readonly string[] = []): SanitizedText {
  return sanitize(text, markers, MIC_RECORD_MAX_CHARS);
}

/**
 * A paid alert's message (a super chat's, a cheer's, a resub's own words) through the chat line's own stages, in
 * their order: the tripwire on the words as they came, then sanitize (normalise, strip, the inert marking) cut whole
 * at the record's cap with its "…" inside it. Only the decision differs: a tripwire hit clears the words (null),
 * and nothing here holds, drops or addresses the alert, because the payment is never refused for its message.
 */
export function cleanAlertMessage(text: string, markers: readonly string[] = []): SanitizedText | null {
  if (isSystemManipulationAttempt(text)) return null;
  const clean = sanitize(text, markers, CHAT_RECORD_ALERT_MAX_CHARS - 1);
  return clean.trim() ? clean : null;
}

/** `sanitizeChatInput` takes three markers per pass; more are defanged in further passes (it is idempotent). */
function sanitize(text: string, markers: readonly string[], maxChars?: number): SanitizedText {
  const options = maxChars === undefined ? {} : { maxChars };
  let out = sanitizeChatInput(text, { open: markers[0], close: markers[1], skip: markers[2] }, options);
  for (let i = 3; i < markers.length; i += 3) {
    out = sanitizeChatInput(out, { open: markers[i], close: markers[i + 1], skip: markers[i + 2] }, options);
  }
  return out as SanitizedText;
}

/** Lower only: at the hard cap the sanitizer's own cut stands, byte for byte as today. */
function cap(text: SanitizedText, maxChars: number, hardCap: number): SanitizedText {
  if (maxChars >= hardCap || text.length <= maxChars) return text;
  return `${cutWhole(text, maxChars)}…` as SanitizedText;
}

function drop(reason: DropReason, text: SanitizedText): LayerEvaluation {
  return { decision: { kind: 'drop', reason }, text };
}

/** The gate's unsafe reading: the system tripwire, or an instruction hijack (here only). */
const isUnsafe = (text: string): boolean => isSystemManipulationAttempt(text) || isInstructionHijack(text);

/** The whole check, with the sanitized text kept for the log. */
export function evaluate(input: LayerCheckInput, config: SecurityLayerConfig): LayerEvaluation {
  const policy = readSecurityLayerConfig(config)[input.channel];
  const role = toSenderRole(input.sender.role);
  const isSelfCheck = input.sender.isSelfCheck === true;

  // The mic's sanitizer cut is the mic's own hard cap; every other channel keeps chat's.
  const sanitized = sanitize(input.text, input.markers, input.channel === 'mic' ? HARD_CAPS.mic : undefined);
  if (input.channel === 'alert' && sanitized.length > policy.maxChars) return drop('too_long', sanitized);
  const text = cap(sanitized, policy.maxChars, HARD_CAPS[input.channel]);

  if (input.channel === 'chat' && input.ignore && !isSelfCheck) {
    const ignored = ignoredBy(input.ignore.senders, input.ignore.prefixes, input.ignore.username, input.text);
    if (ignored) return drop(ignored.reason, text);
  }

  const address = addressDecision(policy.address, { role, isSelfCheck, test: input.test });
  if (address.kind === 'drop') return drop(address.reason, text);

  if (TRIPWIRE_CHANNELS.has(input.channel) && [input.text, ...(input.names ?? [])].some(isUnsafe)) {
    return drop('blocked_unsafe', text);
  }

  if (policy.holdForReview) return { decision: { kind: 'hold', reason: 'held_for_review', text }, text };
  return { decision: { kind: 'allow', text }, text };
}

/** The layer's one entry point (contract `LayerCheck`). */
export function check(input: LayerCheckInput, config: SecurityLayerConfig): LayerDecision {
  return evaluate(input, config).decision;
}
const _contract: LayerCheck = check;
void _contract;

/** The line-level noise probes. The dispatcher owns the state; each probe is asked lazily, in order. */
interface LineNoiseProbes {
  /** A configured bot account (Nakama's own reply accounts). */
  readonly botSender: () => boolean;
  /** Our own reply echoing back (exact text within its TTL). */
  readonly ownEcho: () => boolean;
  /** The same chat id already dispatched (this probe registers the id, so it is asked last). */
  readonly duplicate: () => boolean;
}

/** Bot account, own echo, duplicate: today's order and today's test exemption. Null means the line goes on. */
export function screenLine(input: { readonly text: string; readonly test?: boolean; readonly probes: LineNoiseProbes }): LayerEvaluation | null {
  if (input.test) return null;
  const reason: DropReason | null = input.probes.botSender() ? 'bot_sender'
    : input.probes.ownEcho() ? 'own_echo'
      : input.probes.duplicate() ? 'duplicate' : null;
  return reason ? drop(reason, sanitize(input.text, [])) : null;
}
