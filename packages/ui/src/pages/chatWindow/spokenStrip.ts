/**
 * The strip's pure state: what the companion was heard saying, grouped by reply. Every source counts
 * here: alert lines and idle thoughts are heard too. The utterance is data: nothing about who said it
 * is read from its text.
 */
import { isSpokenUtterance, type SpokenSource } from '../../api/utterance.ts';
import { sanitizeChatInput } from '@nakama/contracts/chatText';

/** Replies shown under the latest one. */
export const STRIP_HISTORY_SHOWN = 4;
/** Replies kept: past this the oldest leave, so a long stream never grows the list. */
export const STRIP_REPLIES_MAX = 1 + STRIP_HISTORY_SHOWN;
/** Phrases kept per reply: a phrase is at most 700 characters, so this bounds one reply's text too. */
export const STRIP_PHRASES_PER_REPLY_MAX = 64;
/** The name on a row when the persona lookup has not answered or failed. */
export const STRIP_NAME_FALLBACK = 'Companion';

interface StripPhrase {
  phraseIndex: number;
  text: string;
}

export interface StripReply {
  replyId: string;
  personaId: string;
  source: SpokenSource;
  /** When its earliest known phrase started: the strip's order, so a seed from history lands where it belongs. */
  startedAt: number;
  /** In spoken order, whatever order they arrived in. */
  phrases: readonly StripPhrase[];
}

/** Oldest first; a stable sort, so two replies started at the same moment keep their arrival order. */
const inOrder = (list: readonly StripReply[]): StripReply[] => [...list].sort((a, b) => a.startedAt - b.startedAt);

/**
 * Add one message if it is a valid phrase and not a repeat. Anything else returns the same list. Replies stay in
 * the order they started, newest last, so history read after live lines can never pass for the latest, and a
 * reply older than everything kept falls straight off.
 */
export function appendStripUtterance(list: readonly StripReply[], raw: unknown): readonly StripReply[] {
  if (!isSpokenUtterance(raw)) return list;
  const phrase: StripPhrase = { phraseIndex: raw.phraseIndex, text: raw.text };
  const at = list.findIndex(reply => reply.replyId === raw.replyId);
  if (at === -1) {
    const reply: StripReply = { replyId: raw.replyId, personaId: raw.personaId, source: raw.source, startedAt: raw.startedAt, phrases: [phrase] };
    const next = inOrder([...list, reply]).slice(-STRIP_REPLIES_MAX);
    return next.includes(reply) ? next : list;
  }
  const reply = list[at]!;
  if (reply.phrases.some(p => p.phraseIndex === raw.phraseIndex)) return list;
  const phrases = [...reply.phrases, phrase].sort((a, b) => a.phraseIndex - b.phraseIndex).slice(-STRIP_PHRASES_PER_REPLY_MAX);
  // A late phrase keeps its reply in place; only a reply that started later becomes the latest.
  return inOrder(list.map((item, index) => (index === at ? { ...item, phrases, startedAt: Math.min(item.startedAt, raw.startedAt) } : item)));
}

/** The latest reply, and the history under it, newest first. */
export function splitStrip(list: readonly StripReply[]): { latest: StripReply | null; history: readonly StripReply[] } {
  const [latest = null, ...history] = [...list].reverse();
  return { latest, history };
}

/** A persona record's name as a row shows it: through the name sanitizer, with a plain fallback. */
export function stripDisplayName(raw: string | undefined): string {
  return sanitizeChatInput(raw ?? '', undefined, { name: true }).trim() || STRIP_NAME_FALLBACK;
}
