/**
 * The wake gate: reads the mic's transcript and says whether the streamer named the companion. Pure: no settings,
 * no contracts beyond the word pattern, no DOM, no network; its config arrives as plain values and nothing is sent.
 *
 * - From the speech prototype's wake word: the name matched ANYWHERE in what was heard; a rolling
 *   buffer of words stamped with their arrival time and a 30 s context; a stable word keeps its first time when a
 *   thought is revised; only a FINAL can wake; a wake consumes the buffer, so it never fires twice.
 * - Ruling (2026-12-02): the active persona's name is the wake word, anywhere in
 *   the sentence; the wake words (hey, yo, wake up, listen) and the general names (agent, bot) are retired. A heard-as
 *   entry is an extra NAME, exact, at any length ("Toddy" wakes Tovar); only the persona's own name gets a near match.
 *   "never mind", "cancel", "forget it" ending the ask still send nothing.
 * - Ruling (2026-12-02): the FIRST word of a multi-word name wakes alone, exact or near (5+
 *   letters, the same first letter), unless it is a filler or title (`NAME_LEAD_WORDS`); the full name still wakes;
 *   a later word alone wakes only as a heard-as entry. `wakeWordOf` names that word for the Persona Editor.
 * - Wake after hey and on a near spelling (a 2026-12-05 session: "Um Hitoddi…" and "Um Hetoddi…" never woke
 *   the persona, heard-as "Toddy"): a one-word name ending in its y sound also wakes, as a near match, on another spelling
 *   of that sound (`soundsAlike`: "Toddi", "Toddie" for "Toddy"), anywhere. And the FIRST word of the sentence (after the
 *   call words, `CALL_ONLY`) may carry a greeting the ears glued on (`FUSED_GREETING`: "Hitoddi" is "hi Toddi"), only
 *   there, so "hiring" or "Hebrew" mid-sentence never wakes a Ring or a Brew.
 */
import { WAKE_WORD_PATTERN } from '@nakama/contracts/settings';

/** How far back the context reaches from the named sentence (the speech prototype's `WAKE_CONTEXT_MS`). */
export const WAKE_CONTEXT_MS = 30_000;
/** One letter off, for the persona's own name of 5 letters or more, sharing its first letter (design D4): shorter
 *  names have too many real words one letter away, and the first letter keeps "craggy" from waking Draggy. */
export const NEAR_MATCH = { maxEdits: 1, minLength: 5 } as const;
/** Fillers and titles that may lead a name ("The Wyrm", "Lil Draggy", "Mr Scales"): such a first word is too common
 *  to wake alone, so the full name is needed (ruling, 2026-12-02). Lower case, matched as a whole word. */
export const NAME_LEAD_WORDS: readonly string[] = [
  'the', 'a', 'an', 'my', 'our', 'lil', 'little', 'big', 'old', 'young', 'baby',
  'mr', 'mrs', 'ms', 'mx', 'miss', 'mister', 'dr', 'doctor', 'sir', 'dame', 'lady', 'lord',
  'king', 'queen', 'prince', 'princess', 'captain', 'capt', 'master', 'saint', 'st', 'uncle', 'aunt', 'auntie',
];

/** Words that may stand beside the name in a sentence that is ONLY a call ("Hey, Draggy?"): the loop then waits for
 *  the ask. Any other word makes the sentence the ask itself. */
const CALL_ONLY = /^(?:hey|yo|hi|hello|oi|listen|wake|up|okay|ok|u+h+|u+m+|uhm|e+r+|erm|a+h+|o+h+|h+m+|yeah|yea|so|well|alright)$/;
/** A greeting the ears glue onto the name ("Hitoddi", "Hetoddi", "Heytoddy"), read only on the call's first word. What
 *  follows must be 4 letters or more and still match a one-word name. */
export const FUSED_GREETING = /^(?:hey|hay|hei|hi|he|ey|ay)(?=\p{L}{4})/u;
/** A closing y sound and its other spellings ("Toddy", "Toddi", "Toddie", "Toddey", "Toddee"). */
const Y_SOUND = /(?:ie|ey|ee|i|y)$/u;
/** The speech prototype's cap on buffered words, so a long quiet stream cannot grow it. */
const MAX_BUFFERED_WORDS = 3000;
/** Final ids remembered after a wake or a cancel, so the same final delivered twice is not read twice. */
const CONSUMED_KEPT = 64;

export interface WakeGateConfig {
  /** The companion's name, as the Persona Editor holds it (one or more words). */
  name: string;
  /** The streamer's heard-as names for it (`wake.heardAs[personaId]`): extra names, matched exactly. */
  heardAs?: readonly string[];
  contextMs?: number;
}

/** What woke it: the name as configured (lower case: the persona's name or a heard-as entry), and whether near. */
interface Heard { name: string; near: boolean }
/** `ask` is the whole named sentence; `context` is what was heard in the 30 s before it. Apart, never joined.
 *  `at` is the sentence's first word's arrival time. */
interface Call extends Heard { ask: string; context: string; at: number }
export type WakeResult =
  | { kind: 'none' }
  /** Named with an ask: send it, with its context (after the pause: the loop's job). */
  | ({ kind: 'wake' } & Call)
  /** Named with nothing else ("Draggy!"): the loop waits for the ask. The buffer is consumed. */
  | ({ kind: 'called' } & Call)
  /** The named sentence ended with "never mind", "cancel" or "forget it": nothing to send. */
  | { kind: 'cancel' };

interface TranscriptUpdate {
  /** The thought's id: every revision of one thought carries the same id. */
  id: string | number;
  /** The whole thought so far (revisions replace, never append). */
  text: string;
  /** When this text arrived (ms). The word times are approximate: arrival, not the decoder's own. */
  at: number;
  final?: boolean;
}

interface Word { word: string; start: number; end: number; text: string; at: number }
interface NameForm { words: string[]; label: string; near: boolean }
interface Found extends Heard { index: number; next: number }

/** The contracts' one word pattern (security W8: the daemon's settings check counts words the same way). */
const WORD = WAKE_WORD_PATTERN;
/** Between the words of one name ("Lord Draggy", "Lord-Draggy", "Mr. Scales": a title's period, then a space). */
const WORD_SEPARATOR = /^\.?[\s\p{Pd}]+$/u;
/** A possessive is still the name: "Draggy's tail" names Draggy. */
const POSSESSIVE = /['’]s$/u;
/** The streamer's hesitations, named once: oh, ah, uh, um, hmm, actually, wait, no. */
const HESITATION = '(?:oh|ah|uh+|um+|hm+|actually|wait|no)';
/** The ways out, as the ask's LAST words, whole words, marked or not (Nemotron writes the streamer's
 *  mid-sentence hesitations bare far more often than after a mark, so no mark can be required). */
const WAY_OUT_AT_END = /(?:^|[^\p{L}\p{N}'’])(?:never\s*mind|cancel(?:\s+(?:it|that))?|forget\s+(?:it|that|about\s+it))[\s\p{P}]*$/iu;
/** Hesitations and marks between a negation and the way out ("don't, uh, cancel that"). */
const LEAD_IN = new RegExp(`(?:[\\s\\p{P}]*(?<![\\p{L}\\p{N}])${HESITATION}(?![\\p{L}\\p{N}]))*[\\s\\p{P}]*$`, 'iu');
/** A way out told NOT to happen is an ask: "don't cancel that", "do not forget it". */
const NEGATED = /(?:^|[^\p{L}\p{N}'’])(?:don['’]?t|do\s+not|not|never|won['’]?t|didn['’]?t|can['’]?t)$/iu;

/** The ask ENDS with a way out, which takes the whole ask back (ruling, 2026-12-01: "fly up… never mind" is
 *  a cancel, with or without a mark before it). A way out followed by more words ("never mind the cat, fly
 *  up") is an ask, and so is one told not to happen ("don't cancel that"). A rare real ask ending in those words costs
 *  one repeat. Read by the gate on one sentence, and by the loop on an ask that grew over several. */
export function endsWithCancel(ask: string): boolean {
  const hit = WAY_OUT_AT_END.exec(ask);
  if (!hit) return false;
  const before = ask.slice(0, hit.index + (/^[^\p{L}\p{N}'’]/u.test(hit[0]) ? 1 : 0)).replace(LEAD_IN, '');
  return !NEGATED.test(before);
}

/** The speech prototype's `tokens()`: each word carries the text up to the next word, so joined words rebuild the original. */
function tokens(text: string, at: number): Word[] {
  const matches = [...text.matchAll(WORD)];
  return matches.map((m, i) => ({
    word: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length, at,
    text: text.slice(i === 0 ? 0 : m.index, matches[i + 1]?.index ?? text.length) + (i === matches.length - 1 ? ' ' : ''),
  }));
}

const split = (phrase: string): string[] => [...phrase.matchAll(WORD)].map((m) => m[0].toLowerCase());

/** The first word of a multi-word name, when it may wake alone (not a filler or title); null otherwise. */
function leadWord(words: readonly string[]): string | null {
  return words.length > 1 && !NAME_LEAD_WORDS.includes(words[0]!) ? words[0]! : null;
}

/** What the streamer says to wake it, as typed: the first word of a multi-word name, or the whole name when it is one
 *  word or its first word is a filler or title. Empty for an empty name. Read by the Persona Editor's hint. */
export function wakeWordOf(displayName: string): string {
  const name = displayName.trim();
  const words = [...name.matchAll(WORD)];
  return words.length > 1 && leadWord(split(name)) ? words[0]![0] : name;
}

function edits(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** The same name with its closing y sound spelt another way ("toddi" for "toddy"). Both must end in that sound, and the
 *  stems before it must be equal and 3 letters or more, so "toady" and "todde" never pass for "toddy". */
export function soundsAlike(heard: string, name: string): boolean {
  const stem = (w: string) => (Y_SOUND.test(w) ? w.replace(Y_SOUND, '') : null);
  const a = stem(heard);
  return a !== null && a.length >= 3 && a === stem(name);
}

export class WakeGate {
  private readonly names: NameForm[];
  private readonly contextMs: number;
  private history: Word[] = [];
  private current: { id: string | number; words: Word[] } | null = null;
  private consumed: (string | number)[] = [];

  constructor(config: WakeGateConfig) {
    const own = split(config.name);
    if (!own.length) throw new Error('The wake gate needs at least one name.');
    const nearable = (word: string) => word.length >= NEAR_MATCH.minLength;
    const lead = leadWord(own);
    const heardAs = (config.heardAs ?? []).map(split).filter((w) => w.length);
    // The full name first, so a whole "Tovar Quillon" is read as the full name; then its first word; then heard-as
    // (exact only). Only the persona's own one word (the name itself, or its first word) gets a near match.
    this.names = [
      { words: own, label: own.join(' '), near: own.length === 1 && nearable(own[0]!) },
      ...(lead ? [{ words: [lead], label: lead, near: nearable(lead) }] : []),
      ...heardAs.map((words) => ({ words, label: words.join(' '), near: false })),
    ];
    this.contextMs = config.contextMs ?? WAKE_CONTEXT_MS;
  }

  /** Mic off, a new conversation, a mode change: forget everything heard. */
  reset(): void { this.history = []; this.current = null; this.consumed = []; }

  update({ id, text, at, final = false }: TranscriptUpdate): WakeResult {
    if (!Number.isFinite(at)) throw new Error('Transcript arrival time is required.');
    if (final && this.consumed.includes(id)) return { kind: 'none' };
    if (this.current && this.current.id !== id) throw new Error('Finish the current transcript before starting another.');
    const source = String(text ?? '');
    const previous = this.current?.words ?? [];
    const words = tokens(source, at);
    // A stable word keeps its first arrival time when the thought is revised (the speech prototype's rule).
    for (let i = 0; i < words.length && words[i]!.word === previous[i]?.word; i++) words[i]!.at = previous[i]!.at;
    this.current = { id, words };
    const found = this.find(source, words);
    // A provisional wake keeps the context before its thought from ageing out while the thought is still spoken.
    const cutoff = (found ? words[0]!.at : at) - this.contextMs;
    this.history = this.history.filter((w) => w.at >= cutoff);
    if (!final) return { kind: 'none' };
    this.current = null;
    if (!found) {
      this.history = [...this.history, ...words].filter((w) => w.at >= at - this.contextMs).slice(-MAX_BUFFERED_WORDS);
      return { kind: 'none' };
    }
    this.consumed = [...this.consumed, id].slice(-CONSUMED_KEPT);
    // A way out drops only the cancelled thought: nothing was sent, so the talk before it stays for the next call.
    if (endsWithCancel(source)) return { kind: 'cancel' };
    const startAt = words[0]!.at;
    const context = this.history.filter((w) => w.at >= startAt - this.contextMs).map((w) => w.text).join('').trim();
    const call: Call = { name: found.name, near: found.near, ask: source.trim(), context, at: startAt };
    this.history = []; // Consumed before the caller sends: an uncertain send never replays this wake.
    const others = words.filter((_, i) => i < found.index || i >= found.next);
    return others.every((w) => CALL_ONLY.test(w.word)) ? { kind: 'called', ...call } : { kind: 'wake', ...call };
  }

  /** The first name in the thought: an exact name (the full name, its first word, or a heard-as entry) anywhere
   *  first; else a one-word name heard near (`nearName`) anywhere; else, on the call's first word only, a one-word
   *  name, exact or near, behind a greeting the ears glued on (`FUSED_GREETING`). */
  private find(text: string, words: Word[]): Found | null {
    for (let i = 0; i < words.length; i++) {
      for (const name of this.names) {
        const next = this.sequenceAt(text, words, i, name.words);
        if (next >= 0) return { index: i, next, name: name.label, near: false };
      }
    }
    for (let i = 0; i < words.length; i++) {
      const label = this.nearName(words[i]!.word.replace(POSSESSIVE, ''));
      if (label) return { index: i, next: i + 1, name: label, near: true };
    }
    const first = words.findIndex((w) => !CALL_ONLY.test(w.word));
    if (first < 0) return null;
    const glued = words[first]!.word.replace(POSSESSIVE, '');
    const rest = glued.replace(FUSED_GREETING, '');
    if (rest === glued) return null;
    const label = this.names.find((n) => n.words.length === 1 && n.words[0] === rest)?.label ?? this.nearName(rest);
    return label ? { index: first, next: first + 1, name: label, near: true } : null;
  }

  /** A one-word name heard not quite as written: the persona's own one word one letter off (5+ letters, the same first
   *  letter), or any one-word name with its closing y sound spelt another way (`soundsAlike`). Returns the name's label. */
  private nearName(heard: string): string | null {
    for (const name of this.names) {
      const [target] = name.words;
      if (name.words.length !== 1 || heard === target) continue;
      if (soundsAlike(heard, target!)) return name.label;
      if (name.near && heard[0] === target![0] && edits(heard, target!) <= NEAR_MATCH.maxEdits) return name.label;
    }
    return null;
  }

  /** The index after `phrase` when its words stand at `at`, joined only by spaces or dashes; -1 otherwise. The last
   *  word may carry a possessive ("Draggy's"). */
  private sequenceAt(text: string, words: Word[], at: number, phrase: readonly string[]): number {
    for (let j = 0; j < phrase.length; j++) {
      const word = words[at + j];
      if (!word) return -1;
      const heard = j === phrase.length - 1 ? word.word.replace(POSSESSIVE, '') : word.word;
      if (heard !== phrase[j] && word.word !== phrase[j]) return -1;
      if (j && !WORD_SEPARATOR.test(text.slice(words[at + j - 1]!.end, word.start))) return -1;
    }
    return at + phrase.length;
  }

}
