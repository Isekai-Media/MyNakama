/**
 * The Companion Studio's Movement section, as words and rules (the screens only lay them out): the five stream events a
 * companion reacts to, a seconds field that empties back to the engine's own data, which event each test alert plays,
 * and the variant a pressed test button shows once the preview's engine reports it. The vocabulary and the bounds are
 * the daemon's (settings/companionBehaviour.ts, THE SETTINGS CONTRACT); this file never adds an event of its own.
 */
import { COMPANION_EVENTS, type CompanionEvent } from '@nakama/contracts/settings';

export type { CompanionEvent };
export { COMPANION_EVENTS, DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE, EVENT_COOLDOWN_SECONDS, IDLE_SECONDS, normalizeCompanionEvents, normalizeCompanionIdle } from '@nakama/contracts/settings';
export type { CompanionEvents, CompanionIdle, EventReaction } from '@nakama/contracts/settings';

const WORDS: Readonly<Record<CompanionEvent, { label: string; sentence: string }>> = {
  mention: { label: 'Mention', sentence: 'Someone in chat says its name.' },
  follow: { label: 'Follow', sentence: 'A new follower.' },
  sub_or_gift: { label: 'Sub or gift', sentence: 'A sub, a resub or gifted subs (a batch is one welcome).' },
  raid: { label: 'Raid', sentence: 'Another channel raids yours.' },
  cheer: { label: 'Cheer', sentence: 'Bits from chat.' },
  first_chatter: { label: 'First-time chatter', sentence: "A viewer's very first message on your channel (it plays the sub dance)." },
};

export const EVENT_CHOICES: ReadonlyArray<{ id: CompanionEvent; label: string; sentence: string }> = COMPANION_EVENTS.map((id) => ({ id, ...WORDS[id] }));

export interface SecondsBounds {
  min: number;
  max: number;
}

type ParsedSeconds = { ok: true; value: number | null } | { ok: false; error: string };

const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

/** A seconds field's text: empty is the default (null); a plain number inside the bounds is kept; anything else says why. */
export function parseSeconds(text: string, bounds: SecondsBounds): ParsedSeconds {
  const t = text.trim();
  if (t === '') return { ok: true, value: null };
  const n = PLAIN_NUMBER.test(t) ? Number(t) : Number.NaN;
  if (!Number.isFinite(n) || n < bounds.min || n > bounds.max) return { ok: false, error: `${bounds.min}–${bounds.max} seconds, or empty for the default` };
  return { ok: true, value: n };
}

/** Which event a test alert's reaction plays (the studio's buttons under the canvas); null: no companion reaction. */
const ALERT_EVENTS: Readonly<Record<string, CompanionEvent>> = {
  mention: 'mention',
  follow: 'follow',
  sub: 'sub_or_gift',
  resub: 'sub_or_gift',
  giftsub: 'sub_or_gift',
  raid: 'raid',
  cheer: 'cheer',
  // first_chatter: none. It plays the dance assigned in its settings, reported under that dance's own event, so its
  // test button names no variant rather than a wrong one.
};

export function alertEvent(kind: string): CompanionEvent | null {
  return Object.prototype.hasOwnProperty.call(ALERT_EVENTS, kind) ? ALERT_EVENTS[kind]! : null;
}

/** A variant in plain words, from its clip id (`event_<event>_<variant>`) or its bare name. */
export function variantLabel(event: string, variant: string): string {
  const prefix = `event_${event}_`;
  const bare = variant.startsWith(prefix) ? variant.slice(prefix.length) : variant;
  const words = bare.split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The latest reaction the preview reported for one event, numbered in arrival order. */
export interface ReportedReaction {
  event: string;
  variant: string;
  seq: number;
}

/** The dash a pressed button shows until its event's reaction is reported. */
export const NOT_REPORTED = '—';

/**
 * What a test button shows under its label: nothing until pressed (or for an alert with no reaction); once pressed, a
 * dash until a reaction for its event arrives after the press (`pressedAt` is the reaction count at the press), then
 * that variant in plain words.
 */
export function pressedReaction(event: CompanionEvent | null, pressedAt: number | undefined, latest: ReportedReaction | null): string | null {
  if (event === null || pressedAt === undefined) return null;
  if (!latest || latest.event !== event || latest.seq <= pressedAt) return NOT_REPORTED;
  return variantLabel(event, latest.variant);
}
