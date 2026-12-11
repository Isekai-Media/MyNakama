/** The words and rules of Settings → Safety (the security layer, B1): plain, one idea each; the panel draws them. */
import type { Address, ChannelPolicy, DropReason, HoldReason, LayerChannel, LayerLogEntry, SecurityLayerConfig } from '../../../api/security.ts';

export const SECURITY_SENTENCE = 'Everything from outside passes this check before your companion sees it; the defaults are how Nakama has always behaved.';
export const SECURITY_FAILED = 'The safety settings could not be read or saved; try again in a moment.';
export const NOT_ACTIVE = "These settings are saved, but the safety layer isn't switched on in this build yet.";

/** The panel's states that are not the settings themselves: no security route in this daemon (a build from before
 *  the layer was switched on, honest and not an error), and a real failure. */
export const SECURITY_SCREEN_WORDS = {
  inactive_no_route: 'These choices open once the safety layer is switched on in a later build.',
  error: SECURITY_FAILED,
} as const;
export const RESET_LABEL = 'Reset to defaults';
export const WHO_LABEL = 'Who may talk to the companion';
export const LIMIT_LABEL = 'Length limit';
export const HOLD_LABEL = 'Hold for my review';
export const HOLD_SENTENCE = 'Each message waits for you to let it through or throw it away; nothing is let through on its own.';

export const CHANNEL_COPY: Record<LayerChannel, { label: string; sentence: string }> = {
  chat: { label: 'Chat messages', sentence: 'What viewers type in your stream chat.' },
  command: { label: 'Chat commands', sentence: 'The commands viewers type to make your companion do something.' },
  alert: { label: 'Alerts', sentence: 'Follows, subscriptions, raids and other stream alerts.' },
  mic: { label: 'Your microphone', sentence: 'What you say to your companion out loud.' },
};

export const ADDRESS_LABEL: Record<Address, string> = {
  everyone: 'Everyone',
  subscribers: 'Subscribers only',
  streamer: 'Only me',
};

/** The choices offered for a channel: exactly the daemon's options for it, in its order. One option is not a choice. */
export function addressChoices(options: readonly Address[]): { address: Address; label: string }[] {
  return options.map((address) => ({ address, label: ADDRESS_LABEL[address] }));
}

/** A typed limit as the layer will keep it: a whole number from 1 up to the cap (lower only); not a number keeps the
 *  current value. */
export function clampLimit(raw: string | number, cap: number, current: number): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || String(raw).trim() === '') return current;
  return Math.min(cap, Math.max(1, Math.floor(n)));
}

export function limitHint(cap: number, fallback: number): string {
  return `Up to ${cap} characters; it can only be made shorter. Default ${fallback}.`;
}

export function defaultLine(policy: ChannelPolicy): string {
  return `Default: ${ADDRESS_LABEL[policy.address]}, ${policy.maxChars} characters, review ${policy.holdForReview ? 'on' : 'off'}.`;
}

/** One channel changed, the rest kept: the config the panel saves whole. */
export function withPolicy(config: SecurityLayerConfig, channel: LayerChannel, patch: Partial<ChannelPolicy>): SecurityLayerConfig {
  return { ...config, [channel]: { ...config[channel], ...patch } };
}

export function isAtDefaults(config: SecurityLayerConfig, defaults: SecurityLayerConfig, channels: readonly LayerChannel[]): boolean {
  return channels.every((ch) => config[ch].address === defaults[ch].address
    && config[ch].maxChars === defaults[ch].maxChars && config[ch].holdForReview === defaults[ch].holdForReview);
}

// ── What the companion ignored (step 2) ──
export const IGNORED_TITLE = 'What the companion ignored';
export const IGNORED_SENTENCE = 'What the safety check set aside or is holding for you; held lines wait until you let them through or throw them away.';
export const IGNORED_EMPTY = 'Nothing has been set aside yet.';
export const IGNORED_FAILED = 'The list could not be read; try again in a moment.';
export const RELEASE_LABEL = 'Release';
export const DISCARD_LABEL = 'Discard';
export const READ_AGAIN = 'Read again';

/** Why the layer set a line aside, in plain words. */
export const REASON_WORDS: Record<DropReason | HoldReason, string> = {
  sender_not_allowed: 'not someone allowed to talk to the companion',
  too_long: 'longer than the length limit',
  blocked_unsafe: 'it tried to give the companion orders',
  bot_sender: 'it came from a bot',
  own_echo: "the companion's own words coming back",
  duplicate: 'the same message again',
  ignored_sender: 'from someone you ignore',
  ignored_prefix: 'a kind of message you ignore',
  held_for_review: 'held for your review',
};

export function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function reasonLine(entry: LayerLogEntry): string {
  return entry.reason ? REASON_WORDS[entry.reason] : '';
}

/** What happened to the line: set aside, waiting for you, or what you did with it. */
export function entryStatus(entry: LayerLogEntry): string {
  if (entry.kind !== 'hold') return 'Set aside';
  if (entry.resolved === 'released') return 'You let it through';
  if (entry.resolved === 'discarded') return 'You threw it away';
  return 'Waiting for you';
}

/** Newest first, for reading. */
export function newestFirst(entries: readonly LayerLogEntry[]): LayerLogEntry[] {
  return [...entries].reverse();
}
