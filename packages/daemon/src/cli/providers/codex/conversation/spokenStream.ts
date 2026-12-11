/**
 * The phrase reader: speech starts while Codex is still writing. A port of the conversation prototype's
 * `lib/spoken-stream.mjs` (its sentence and clause boundaries, its reconcile, its rule that a
 * screen shape it does not plainly know is left to the record), fitted to Nakama.
 *
 * THE BOUNDARY: chat can never choose words the companion speaks. The prompt Nakama pastes holds outside text
 * (stream context), and Codex paints the whole prompt back into its history. Three defences, each enough alone:
 *  1. The region. Speech is read only from BELOW the owned prompt's last painted row. The reader finds the last
 *     prompt row, then walks the rows under it and requires them to be the prompt it sent, piece by piece and to
 *     the end. Until the echo is whole there is no region to read; an echo that is not the prompt (cut, changed,
 *     a placeholder) means the reader does not know where the prompt ends, and nothing on that screen is read.
 *     An answer starts only at the left edge, as Codex paints its own; the prompt's rows are indented.
 *  2. The words. A phrase that is in the prompt Nakama sent is never spoken, compared with every invisible
 *     character and all whitespace removed, so a wrap or a zero-width character cannot split it out of sight.
 *     One such sighting leaves the whole turn to the record.
 *  3. The marker. A prompt that carries the persona's open marker never streams at all.
 *
 * Inside the answer: only what stands between the persona's reply markers, whole sentences only (a close marker
 * on the screen is not the end: Codex re-inserts a finished answer row by row above it).
 *
 * As in the prototype, the screen never decides whose answer it is: the session calls `observe` only after the record
 * holds the exact receipt of this turn's prompt, and `finish` with the record's own final message. `observe`
 * and `finish` never throw; a reader that was switched off keeps what it said, and `finish` speaks the rest.
 */
import type { ResponseFormat } from '../../../../personas/types.js';

interface SpokenStreamOptions {
  format: ResponseFormat;
  /** The prompt as Nakama sent it. */
  prompt: string;
  onPhrase: (phrase: string) => void;
  onDiagnostic?: (diagnostic: Record<string, unknown>) => void;
}

/** How a turn's speech ended: `streamed` when at least one phrase came from the screen, `matched` when the
 *  record's answer starts with everything that was said. */
interface SpokenOutcome { streamed: boolean; matched: boolean }

// Codex paints Markdown links as "label (URL)". Compare and speak the same projection for both sources;
// destinations never become speech or sentence stops.
function clean(text: string, final = true): string {
  text = text.replace(/[^]*/g, '')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]*\)/g, '$1')
    .replace(/\(\s*https?:\/\/[^)]*\)/g, '');
  if (!final) {
    // A link may arrive over several paints. Hold its unfinished syntax instead of emitting an opening
    // bracket or parenthesis that the final copy won't have.
    text = text.replace(/\[[^\]]*(?:\]\([^)]*)?$/, '')
      .replace(/\(\s*(?:https?:\/\/[^)]*|https?:?\/?\/?)$/, '');
  }
  return text.replace(/https?:\/\/\S+/g, '').replace(/[*#`]/g, '')
    .replace(/\s+/g, ' ').replace(/\s+([,.;!?])/g, '$1').trim();
}

/** Characters that paint nothing, as code point ranges: soft hyphen, joiners and zero-width characters, direction
 *  marks, line and paragraph separators, variation selectors, fillers, tags. Spelled as numbers on purpose: a
 *  separator written into a pattern would end the line it stands on. */
const UNSEEN: ReadonlyArray<readonly [number, number]> = [
  [0x00ad, 0x00ad], [0x034f, 0x034f], [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f],
  [0x200b, 0x200f], [0x2028, 0x202f], [0x205f, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff],
  [0xffa0, 0xffa0], [0xe0000, 0xe0fff],
];
/** A text as only its visible characters, compatibility forms folded: what two paintings of one text share,
 *  however either was wrapped, spaced or salted with characters nobody can see. */
function squash(text: string): string {
  let seen = '';
  for (const char of text.normalize('NFKC')) {
    const point = char.codePointAt(0)!;
    if (/\s/.test(char) || UNSEEN.some(([from, to]) => point >= from && point <= to)) continue;
    seen += char;
  }
  return seen;
}

/** A prompt's first painted row: the prompt mark at the left edge. The empty composer is not one. */
const PROMPT_ROW = /^› (?!Ask Codex to do anything\s*$)/;
/** Where Codex starts its own answer: a bullet at the left edge. The prompt's rows, and an answer's further
 *  rows, are indented. */
const ANSWER_ROW = /^• /;
/** Painted under a turn once it has ended. */
const FINISHED_ROW = /^\s*Worked for /;
const chrome = (line: string): boolean =>
  /(?:esc to interrupt|^\s*• (?:Working|Thinking|Reconnecting|Retrying|Compacting|Waiting for|Ran |Searching|Searched|Browsing|Opened|Reading|Read )|^\s*Worked for |^\s*GPT-|^\s*› |^\s*■ |^\s*⚠)/i.test(line);

/**
 * Defence 1. The rows of the screen below the owned prompt's last painted row, or why there are none to read.
 * The last prompt row must begin this turn's prompt, and the rows under it must continue it to its end: only
 * then is it known where the prompt stops and the answer can begin. Ownership is by that row, not by counting
 * prompt rows: a long session's earlier rows scroll out of the buffer and a count goes wrong.
 */
export function answerRegion(lines: readonly string[], prompt: string, promptSeen?: string): { rows: string[] } | { hold: string } {
  const target = promptSeen ?? squash(prompt);
  let at = lines.length - 1;
  while (at >= 0 && !PROMPT_ROW.test(lines[at]!)) at--;
  if (at < 0 || !target) return { hold: 'prompt-ownership' };
  let seen = squash(lines[at]!.slice(2));
  // Another turn's prompt, or a row that holds more than was sent: not this turn's.
  if (!seen || !target.startsWith(seen)) return { hold: 'prompt-ownership' };
  let next = at + 1;
  while (seen.length < target.length) {
    if (next >= lines.length) return { hold: 'await-prompt-echo' };
    const row = lines[next]!, piece = squash(row);
    if (piece) {
      // A further row of the prompt is indented and is the prompt's next piece, no more and no less.
      if (!/^\s/.test(row) || !target.startsWith(seen + piece)) return { hold: 'prompt-echo-unmatched' };
      seen += piece;
    }
    next++;
  }
  return { rows: lines.slice(next) };
}

// Keep common English titles and initials attached to the following word. A small boundary rule, not a
// pronunciation dictionary. `followed`: something visible comes after this text, so a sentence may end at its end.
function sentenceEnd(text: string, final: boolean, followed: boolean): number {
  for (const hit of text.matchAll(/[.!?]+[”"')\]]*(?=\s+\S|$)/g)) {
    const end = hit.index + hit[0].length;
    if (end === text.length && !final && !followed) continue;
    if (hit[0].startsWith('.')) {
      const prefix = text.slice(0, hit.index);
      if (/(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e)|\b[A-Z]|\b(?:[A-Za-z]\.)+[A-Za-z])$/i.test(prefix)) continue;
      if (hit[0].startsWith('..') && /^\s+[a-z]/.test(text.slice(end))) continue;
    }
    return end;
  }
  return -1;
}

/** The first phrase is short so the voice starts soon; later ones may run longer. */
const FIRST_PHRASE_TARGET = 95;
const LATER_PHRASE_TARGET = 180;
const MAX_PHRASE = 220;

interface ReplyBody { text: string; followed: boolean }

export class SpokenStream {
  private readonly open: string;
  private readonly close: string;
  private readonly skip: string;
  /** The prompt as only its visible characters: what defence 2 compares a phrase against. */
  private readonly promptSeen: string;
  private spoken = '';
  private disabled = false;
  private readonly holds = new Set<string>();
  private lastHold = 'no-owned-answer';
  private firstVisibleAt: number | null = null;

  constructor(private readonly options: SpokenStreamOptions) {
    this.open = clean(options.format.openMarker);
    this.close = clean(options.format.closeMarker);
    this.skip = clean(options.format.skipMarker);
    this.promptSeen = squash(options.prompt ?? '');
    // Defence 3. Nakama's own prompt never spells the marker and outside text is defanged of it before it is
    // pasted, so a prompt that carries it is not one to read answers beside.
    const marker = squash(options.format.openMarker).toLowerCase();
    if (!marker || this.promptSeen.toLowerCase().includes(marker)) this.disable('prompt-carries-marker');
  }

  /** Everything said so far, as one cleaned text. */
  get said(): string { return this.spoken; }

  private hold(reason: string): void { this.lastHold = reason; this.holds.add(reason); }

  /** Stop reading the screen for this turn. What was said is kept: `finish` still speaks the unsaid rest. */
  disable(reason: string): void { this.disabled = true; this.hold(reason); }

  /** What is inside the reply markers of a cleaned text; undefined when there is no reply to speak (yet). */
  private body(text: string, final: boolean): ReplyBody | undefined {
    if (!this.open || !this.close) return undefined;
    const at = text.indexOf(this.open);
    if (at < 0) return undefined;
    // A skip is silence, whatever follows it.
    if (this.skip && text.slice(0, at).includes(this.skip)) return undefined;
    const inside = text.slice(at + this.open.length);
    const end = inside.indexOf(this.close);
    if (end >= 0) return { text: inside.slice(0, end).trim(), followed: true };
    if (final) return { text: inside.trim(), followed: false };
    // The close marker may be half painted: hold whatever could be its beginning, and note that the answer's
    // last sentence has something after it.
    for (let n = Math.min(this.close.length - 1, inside.length); n > 0; n--) {
      if (inside.endsWith(this.close.slice(0, n))) return { text: inside.slice(0, -n).trim(), followed: true };
    }
    return { text: inside.trim(), followed: false };
  }

  /** The screen changed, after the record took this turn's prompt. Never throws: a fault while reading
   *  switches the reader off for the turn and keeps what it said. */
  observe(lines: readonly string[]): void {
    if (this.disabled) return;
    try { this.read(lines); } catch { this.disable('screen-read-fault'); }
  }

  private read(lines: readonly string[]): void {
    const region = answerRegion(lines, this.options.prompt, this.promptSeen);
    if ('hold' in region) { this.hold(region.hold); return; }
    const tail = region.rows;
    // A turn that already ended is not this one: the same prompt asked again, its new row not painted yet.
    if (tail.some((row) => FINISHED_ROW.test(row))) { this.hold('finished-turn'); return; }
    const first = tail.findIndex((line) => ANSWER_ROW.test(line) && !chrome(line));
    if (first < 0) { this.hold('no-owned-answer'); return; }
    this.firstVisibleAt ??= Date.now();
    const answer: string[] = [];
    for (let i = first; i < tail.length; i++) {
      const row = tail[i]!;
      if (chrome(row)) break;
      // A second bullet can be CLI activity or another message; leave it for the record.
      if (i > first && ANSWER_ROW.test(row)) { this.hold('ambiguous-second-bullet'); break; }
      // An answer's further rows are indented; anything else at the left edge is not the answer.
      if (i > first && row.trim() && !/^\s/.test(row)) break;
      answer.push(i === first ? row.replace(ANSWER_ROW, '') : row);
    }
    const body = this.body(clean(answer.join('\n'), false), false);
    if (!body) { this.hold('no-reply-marker'); return; }
    // A close marker on the screen is not the end of the answer. When a turn ends, Codex re-inserts the finished
    // answer a row at a time ABOVE the marker (seen live), so a "closed" answer can still be missing its last rows.
    // The screen therefore only ever releases whole sentences; words with no sentence end wait for the record.
    this.consume(body.text, false, body.followed);
  }

  private consume(text: string, final: boolean, followed = false, fromRecord = false): void {
    if (!text.startsWith(this.spoken)) {
      // A redraw can temporarily hide painted cells. Never revise audio already emitted.
      this.hold('prefix-repaint-or-revision');
      return;
    }
    let rest = text.slice(this.spoken.length).trimStart();
    while (rest && !this.disabled) {
      // Require the next character to be visible, so a partial final word is never spoken.
      let end = sentenceEnd(rest, final, followed);
      const target = this.spoken ? LATER_PHRASE_TARGET : FIRST_PHRASE_TARGET;
      // Prefer a complete short sentence. Don't release a comma fragment as soon as it paints: the rest of
      // the sentence often arrives one frame later. Long replies still stream at clauses, with a bounded
      // word fallback.
      if ((end < 0 || end > MAX_PHRASE) && rest.length > target + 15) {
        const clause = /[,;:](?=\s+\S)|[—–](?=\S|\s+\S)/g;
        let hit: RegExpExecArray | null;
        while ((hit = clause.exec(rest))) { if (hit.index >= 40 && hit.index <= target) { end = hit.index + 1; break; } }
        if ((end < 0 || end > MAX_PHRASE) && rest.length > MAX_PHRASE) end = rest.lastIndexOf(' ', LATER_PHRASE_TARGET);
      }
      if (end < 0 && final) end = rest.length;
      if (end <= 0) { if (this.lastHold !== 'ambiguous-second-bullet') this.hold('await-phrase-boundary'); break; }
      const phrase = rest.slice(0, end).trim();
      // Defence 2. What Nakama itself pasted is the prompt, never the answer, however it was wrapped or spaced
      // on the way to the screen. Leave this turn to the record.
      if (!fromRecord && this.promptSeen.includes(squash(phrase))) { this.disable('prompt-echo'); return; }
      this.spoken = clean(`${this.spoken} ${phrase}`);
      try { this.options.onPhrase(phrase); } catch { this.disabled = true; return; }
      rest = rest.slice(end).trimStart();
    }
  }

  /** The record's final message for this turn. Speaks only the unsaid rest of an answer that was already
   *  streaming, and nothing more when the record does not start with what was said. Never throws. */
  finish(record: string): SpokenOutcome {
    const body = this.body(clean(record ?? ''), true);
    const text = body?.text ?? '';
    const streamed = this.spoken.length > 0;
    const matched = text.startsWith(this.spoken);
    try {
      this.options.onDiagnostic?.({
        fallback: !streamed && Boolean(text), reason: this.lastHold, holds: [...this.holds], firstVisibleAt: this.firstVisibleAt,
        streamedCharacters: this.spoken.length, finalCharacters: text.length, finalAt: Date.now(),
        reconciliation: matched ? 'matched' : 'changed',
      });
    } catch { /* a diagnostic's fault is nobody's speech */ }
    // The rest comes from the record, which is the answer: the screen's holds no longer apply to it.
    this.disabled = false;
    if (streamed && matched) this.consume(text, true, false, true);
    this.disabled = true;
    return { streamed, matched };
  }
}
