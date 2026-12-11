/**
 * sanitizeSpoken — clean a CLI reply for TTS (s-voice-latency polish). The conversation
 * prompt asks for plain speech, but LLM CLIs still leak markdown/emoji/stage directions,
 * and TTS engines READ them: web-speech says "asterisk grins asterisk" and spells out
 * emoji names ("face with tears of joy"), which wrecks the conversational feel.
 * Pure + fast — applied to every spoken conversation reply just before the say.
 */

/** Emoji + pictographs + symbol ranges TTS engines narrate (BMP + astral planes). */
const EMOJI_RE =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{1F1E6}-\u{1F1FF}]/gu;

/** A bracketed word at the very start of a cleaned line: the shape the speaker-tag rule strips. */
const LEFTOVER_LEADING_BRACKET = /^\[([^\]\n]{1,32})\]/;

export function sanitizeSpoken(text: string): string {
  let t = text ?? '';
  // Leading "[Name] " speaker tag — persona reply format prefixes chat replies with it
  // (dispatcher convention), but SPEECH must not open with the co-host announcing its own
  // name tag. Leading only: mid-text brackets ("press [E]") are left alone.
  t = t.replace(/^\s*\[[^\]\n]{1,32}\]\s*[:,-]?\s*/, '');
  // code fences / inline code → keep the content, drop the fencing
  t = t.replace(/```[a-z]*\n?/gi, ' ').replace(/`([^`]*)`/g, '$1');
  // *stage directions* and *emphasis* — drop asterisk/underscore markers (keep the words)
  t = t.replace(/\*{1,3}([^*]*)\*{1,3}/g, '$1').replace(/_{2,}([^_]*)_{2,}/g, '$1');
  // markdown headings / bullets / blockquotes at line starts
  t = t.replace(/^[ \t]*(?:#{1,6}|[-*•>]+)[ \t]+/gm, '');
  // links: [label](url) → label; bare URLs → a speakable placeholder
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  t = t.replace(/https?:\/\/\S+/gi, 'link');
  // emoji + variation selectors/ZWJ
  t = t.replace(EMOJI_RE, '');
  t = foldTypography(t);
  // whitespace: collapse runs, tidy space before punctuation
  t = t.replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').replace(/(?:,\s*){2,}/g, ', ').replace(/^[,\s]+/, '').trim();
  // Every say is cleaned twice (the conversation service, then the hub). A bracket the cleaning left at the very
  // start would be read as a speaker tag by the second pass and dropped with its words ("[E] to interact"): its
  // brackets go and its words stay, so a cleaned line is unchanged by another pass.
  t = t.replace(LEFTOVER_LEADING_BRACKET, '$1');
  return t;
}

/**
 * Typographic punctuation in the spoken copy becomes its plain form: a voice gains nothing from a curly quote, and
 * a line that holds one may not reach the voice at all (2026-11-12: every reply with a closing curly quote lost its
 * speech). The rules are the conversation prototype's spoken copy (`lib/speech-policy.mjs`), less two rules: the
 * ellipsis character is left as it is (the hub's phrase tests pin it), and plain hyphens are untouched.
 */
function foldTypography(text: string): string {
  return text
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[­​﻿]/g, '')
    .replace(/[‐‑]/g, '-')
    // A dash between two numbers with no space is a range. With a space before it, or in front of a number that
    // has no number before it, it is a minus ("10 – 3 equals 7", "–5 degrees"). Any other dash is a pause.
    .replace(/(?<=\d)–(?=\d)/g, ' to ')
    .replace(/(?<=\d)\s+–\s*(?=\d)/g, ' minus ')
    .replace(/(^|[\s(])–(?=\d)/g, '$1minus ')
    .replace(/\s*[–—]+\s*/g, ', ');
}

/** Why a spoken reply was shortened: it passed its budget, or it passed it with no sentence end to stop at. */
type SpokenCut = 'over-budget' | 'no-sentence-end';

/** A sentence may run past the budget to reach its end, up to this many times the budget. */
const SENTENCE_OVERRUN = 2;
const TITLE_BEFORE_DOT = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e)$/i;
const INITIAL_BEFORE_DOT = /(?:\b[A-Z]|\b(?:[A-Za-z]\.)+[A-Za-z])$/;

/**
 * The offsets just past each sentence end in `text`. A title, an initial and a dotted short form do not end a
 * sentence (the conversation prototype's rule, `lib/spoken-stream.mjs`).
 */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (const hit of text.matchAll(/[.!?]+["')\]]*(?=\s|$)/g)) {
    const before = text.slice(0, hit.index);
    if (hit[0].startsWith('.') && !hit[0].startsWith('..') && (TITLE_BEFORE_DOT.test(before) || INITIAL_BEFORE_DOT.test(before))) continue;
    const end = hit.index + hit[0].length;
    // Trailing dots before a lower-case word are a pause inside the sentence.
    if (hit[0].startsWith('..') && /^\s+[a-z]/.test(text.slice(end))) continue;
    ends.push(end);
  }
  return ends;
}

/**
 * The length budget of one spoken reply, whether it is spoken whole or handed over a phrase at a time. A reply
 * inside its budget is untouched. One that passes it stops at a sentence end: the last whole sentence that fits; a
 * sentence already begun is finished first (a spoken clause cannot be unsaid). Only with no sentence end in reach
 * does it stop on a whole word. After it stops, nothing more is taken.
 */
export class SpokenBudget {
  private readonly parts: string[] = [];
  private length = 0;
  private closed = false;
  private why: SpokenCut | null = null;

  constructor(private readonly max: number) {}

  /** Why the reply was shortened, or null while everything handed over was spoken. */
  get cut(): SpokenCut | null { return this.why; }
  /** Everything taken so far, as one line. */
  get said(): string { return this.parts.join(' '); }

  /** The part of `line` to speak now ('' when none of it is). `line` is already cleaned for speech. */
  take(line: string): string {
    const text = (line ?? '').trim();
    if (!text) return '';
    if (this.closed) { this.why ??= 'over-budget'; return ''; }
    const gap = this.parts.length ? 1 : 0;
    const room = this.max - this.length - gap;
    if (text.length <= room) return this.keep(text);
    const ends = sentenceEnds(text);
    const midSentence = this.parts.length > 0 && sentenceEnds(this.said).at(-1) !== this.said.length;
    let end = ends.filter(e => e <= room).at(-1);
    if (end === undefined && (midSentence || !this.parts.length)) {
      // Finish the sentence in flight, or keep a long first sentence whole, as far as the overrun allows.
      const reach = this.max * SENTENCE_OVERRUN - this.length - gap;
      const first = ends[0];
      if (first !== undefined && first <= reach) end = first;
      // A clause of a sentence still being written: its end comes with a later phrase.
      else if (first === undefined && midSentence && text.length <= reach) return this.keep(text);
    }
    this.closed = true;
    if (end === undefined) {
      if (midSentence || !this.parts.length) {
        this.why = 'no-sentence-end';
        const word = room > 0 ? text.slice(0, room + 1).lastIndexOf(' ') : -1;
        return this.keep(word > 0 ? text.slice(0, word).replace(/[\s,;:-]+$/, '') : '');
      }
      this.why = 'over-budget';
      return '';
    }
    if (end < text.length) this.why = 'over-budget';
    return this.keep(text.slice(0, end).trim());
  }

  private keep(text: string): string {
    if (!text) return '';
    this.length += text.length + (this.parts.length ? 1 : 0);
    this.parts.push(text);
    return text;
  }
}

/** One whole reply held to its budget: the text to speak, and why it was shortened (null when it was not). */
export function fitSpoken(text: string, max: number): { text: string; cut: SpokenCut | null } {
  const budget = new SpokenBudget(max);
  return { text: budget.take(text), cut: budget.cut };
}
