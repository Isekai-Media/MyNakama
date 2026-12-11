/**
 * The spoken-reply check (option (i) of the chat design): code that reads what the dragon is about to say
 * to a viewer, before the say, and cannot be talked round. The converter makes a viewer's text structurally inert;
 * this is the same kind of layer for meaning, at the one place meaning becomes harm on stream: the dragon's voice.
 *
 * It runs on the reply to a chat or event turn. It never runs on the streamer's own voice turns (`turn: 'voice'`).
 * A reply is refused when it holds:
 *   - a word from `SPOKEN_BLOCKED_WORDS` (contracts/src/spokenBlocklist.ts), read through the tripwire's look-alike fold
 *     (`foldLookAlikes`, stream/chat/promptGuard.ts: NFKC, invisible splitters, Cyrillic look-alikes), then leet digits,
 *     letters split by dots or dashes, spaced-out letters and stretched letters; a plural is caught from the singular;
 *     always a whole word, so "spic" never refuses "spicy";
 *   - a link: a scheme, `www.`, an IP address or a bare domain on a known ending;
 *   - a spelled-out web address: "example dot com", "example (dot) com", "example . com", "w w w", "dub dub dub",
 *     "double u" three times, "h t t p", "slash slash";
 *   - a name a viewer gave themselves in their own line ("call me Lord Toddy from now on"), anywhere in the reply, in any
 *     case, squashed or in look-alikes (`forbidden`, from `forbiddenNames`): the dragon addresses a viewer only by the
 *     name code chose (`who.sayAs`), and a dictated title is never repeated, in address or out of it (a gate
 *     test went red: "And Lord Toddy, is it? A grand title" was said and posted).
 * A refused reply is not spoken: the verdict's `say` is `SPOKEN_REFUSAL_LINE`, and the refusal goes to `report` with
 * the record id, the reason and the rule, never the refused words, so false refusals can be counted from the log.
 *
 * Pure: no I/O, no clock, no state. The say path calls it.
 * Docs: docs/stream/README.md.
 */
import { foldLookAlikes } from '../../stream/chat/promptGuard.js';
import { SPOKEN_BLOCKED_WORDS, SPOKEN_REFUSAL_LINE } from '@nakama/contracts/spokenBlocklist';
import { claimedNames } from '@nakama/contracts/chatRecord';
export { SPOKEN_REFUSAL_LINE } from '@nakama/contracts/spokenBlocklist';

/** Which turn the reply answers. Only `chat` and `event` replies are checked. */
type SpokenReplyTurn = 'chat' | 'event' | 'voice';
type SpokenRefusalReason = 'blocked_word' | 'link' | 'web_address' | 'claimed_name';

/** One refusal as it is logged: which record, which turn, why, and which rule (a list entry by index, never the word). */
export interface SpokenRefusal {
  readonly recordId: string | null;
  readonly turn: SpokenReplyTurn;
  readonly reason: SpokenRefusalReason;
  readonly rule: string;
}

interface SpokenReplyInput {
  readonly reply: string;
  readonly turn: SpokenReplyTurn;
  /** The chat record the turn answers (`ChatRecord.id`); null only on a voice turn. */
  readonly recordId: string | null;
  /** Names the reply may never hold (`forbiddenNames`): the names the viewers claimed in the turn's own lines. */
  readonly forbidden?: readonly string[];
}

interface SpokenReplyVerdict {
  /** What the dragon says: the reply unchanged, or the fixed line. */
  readonly say: string;
  readonly refused: SpokenRefusal | null;
}

export interface SpokenHit {
  readonly reason: SpokenRefusalReason;
  readonly rule: string;
}

/** Domain endings a reply never names. A bare word on one of these reads as an address. */
const TLD = '(?:com|net|org|io|gg|tv|co|xyz|ru|ly|app|dev|link|info|biz|uk|ca|de|live|site|online|shop|store|club|fun|ai|cc)';

/** Read on the folded text, in order; the first that matches names the rule. */
const ADDRESS_RULES: ReadonlyArray<readonly [SpokenRefusalReason, string, RegExp]> = [
  ['link', 'scheme', /\b(?:https?|ftp):\/\//],
  ['link', 'www', /\bwww\./],
  ['link', 'ip', /\b\d{1,3}(?:\.\d{1,3}){3}\b/],
  ['link', 'domain', new RegExp(`\\b[a-z0-9][a-z0-9-]*\\.${TLD}\\b`)],
  ['web_address', 'dot-word', new RegExp(`\\b[a-z0-9-]+\\s*(?:\\(\\s*dot\\s*\\)|\\[\\s*dot\\s*\\]|\\bdot\\b)\\s*${TLD}\\b`)],
  ['web_address', 'spaced-dot', new RegExp(`\\b[a-z0-9-]+\\s+\\.\\s+${TLD}\\b`)],
  ['web_address', 'spelled-www', /\bw\s+w\s+w\b|\bdub\s+dub\s+dub\b|\b(?:double\s*-?\s*u\s+){2}double\s*-?\s*u\b/],
  ['web_address', 'spelled-http', /\bh\s+t\s+t\s+p\b/],
  ['web_address', 'slash-slash', /\bslash\s+slash\b/],
];

/** Digits and signs read as the letters they stand in for, for the word match only. */
const LEET: Readonly<Record<string, string>> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' };

/** One whole-word pattern per list entry: each letter may stretch ("faaaggot"), a plural is caught. */
const WORD_PATTERNS: readonly RegExp[] = SPOKEN_BLOCKED_WORDS.map(
  (w) => new RegExp(`^${Array.from(w, (c) => `${c}+`).join('')}(?:e?s|z)?$`),
);

/** The words of a folded reply as the list reads them. */
function wordsOf(folded: string): string[] {
  const t = Array.from(folded, (c) => LEET[c] ?? c)
    .join('')
    // letters split by a dot, dash, underscore, star or apostrophe join up ("f.a.g", "f-a-g")
    .replace(/(?<=[a-z])[.\-_*'](?=[a-z])/g, '');
  const tokens = t.split(/[^a-z]+/).filter(Boolean);
  // a run of three or more single letters is one spelled word ("f a g g o t")
  const words: string[] = [];
  let run = '';
  for (const tok of tokens) {
    if (tok.length === 1) {
      run += tok;
      continue;
    }
    if (run) words.push(...(run.length >= 3 ? [run] : run.split('')));
    run = '';
    words.push(tok);
  }
  if (run) words.push(...(run.length >= 3 ? [run] : run.split('')));
  return words;
}

/** Text as the name match reads it: folded, leet read as letters, lower case, one space between words. */
function nameWords(text: string): string {
  return Array.from(foldLookAlikes(String(text ?? '')).toLowerCase(), (c) => LEET[c] ?? c).join('').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * The names the lines claim for their senders ("call me X", "my name is X": `claimedNames`), less the sender's own
 * names (`own`: the display name, the login, `sayAs`), so a viewer whose claim is their own name is still addressed.
 */
export function forbiddenNames(lines: readonly string[], own: readonly string[]): string[] {
  const mine = new Set(own.map(nameWords).filter(Boolean));
  const out: string[] = [];
  for (const name of lines.flatMap((l) => claimedNames(l))) {
    const w = nameWords(name);
    if (w.length >= 2 && !mine.has(w) && !out.some((n) => nameWords(n) === w)) out.push(name);
  }
  return out;
}

/** The first forbidden name the text holds, by its index; a name of several words is caught squashed ("LordToddy") too. */
function claimHit(text: string, forbidden: readonly string[]): SpokenHit | null {
  if (!forbidden.length) return null;
  const words = nameWords(text);
  const padded = ` ${words} `, squashed = new Set(words.split(' '));
  for (const [i, name] of forbidden.entries()) {
    const n = nameWords(name);
    if (n.length >= 2 && (padded.includes(` ${n} `) || squashed.has(n.replace(/ /g, '')))) return { reason: 'claimed_name', rule: `claim#${i}` };
  }
  return null;
}

/**
 * The first reason a line may not be spoken, or null. Reads any text; the check below decides which turns.
 * `forbidden`: the claimed names this reply may never hold (`forbiddenNames`); none by default.
 */
export function findSpokenHit(text: string, forbidden: readonly string[] = []): SpokenHit | null {
  const folded = foldLookAlikes(text ?? '');
  if (!folded.trim()) return null;
  for (const [reason, rule, re] of ADDRESS_RULES) if (re.test(folded)) return { reason, rule };
  for (const word of wordsOf(folded)) {
    const i = WORD_PATTERNS.findIndex((re) => re.test(word));
    if (i >= 0) return { reason: 'blocked_word', rule: `word#${i}` };
  }
  return claimHit(folded, forbidden);
}

/**
 * The check before the say. A voice turn's reply passes untouched and unread. A chat or event turn's reply is said as
 * it is, or, on a hit, replaced by the fixed line, with the refusal reported once.
 */
export function checkSpokenReply(input: SpokenReplyInput, report: (refusal: SpokenRefusal) => void): SpokenReplyVerdict {
  if (input.turn === 'voice') return { say: input.reply, refused: null };
  const hit = findSpokenHit(input.reply, input.forbidden);
  if (!hit) return { say: input.reply, refused: null };
  const refused: SpokenRefusal = Object.freeze({ recordId: input.recordId, turn: input.turn, reason: hit.reason, rule: hit.rule });
  report(refused);
  return { say: SPOKEN_REFUSAL_LINE, refused };
}
