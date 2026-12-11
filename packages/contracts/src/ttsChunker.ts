/**
 * TTS chunker (s-tts-architecture P2) — split an utterance into short synth chunks so the FIRST
 * chunk synthesizes fast (first audio ASAP) and the rest stream in while it plays. Pure + headless-
 * testable (no audio/worker). Strategy: sentences first (keep their end punctuation); a long
 * sentence is split on clause punctuation (, ; : — ); anything still over the hard cap is split on
 * word boundaries. The FIRST chunk is allowed to be smaller (`firstChunkChars`) to minimise the
 * time-to-first-audio that the viewer perceives as latency.
 *
 * THE LAW: a break only ever falls on whitespace, so the chunks joined with one space ARE the line.
 * A chunk is spoken as written and reported to the hub, which publishes it only if the line contains
 * it (`daemon/src/avatar/hub.ts` `speakPhrase`), so a break inside `twitch.tv` is a pause in the voice
 * and a phrase the strip never shows.
 */

export interface ChunkOpts {
  /** Hard max characters per chunk (word-boundary split above this). */
  maxChars?: number;
  /** The first chunk may be this short so first audio lands sooner. */
  firstChunkChars?: number;
}

/**
 * The space after end punctuation (and any closing quote or bracket). A dot inside a word is no end
 * (`v1.2`, `3.5`, `twitch.tv`), nor are the abbreviations named here; `etc.` is left out because it
 * can end a sentence. Not splitting is always safe: a long sentence still falls to clauses and words.
 */
const SENTENCE_BREAK = /(?<=[.!?…]["'”’)\]]*)(?<!\b(?:e\.g|i\.e|vs|mr|mrs|ms|dr)\.)\s+/i;
/** The space after a clause mark: `1,000`, `12:30` and `well-known` are one word each. */
const CLAUSE_BREAK = /(?<=[,;:—–-])\s+/;

/** Greedy word-boundary split of `s` into pieces ≤ `max` chars (never splits mid-word unless a
 *  single word exceeds `max`, in which case that word becomes its own piece). */
function packWords(s: string, max: number): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= max) cur += ' ' + w;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

/** Split a single sentence into ≤ maxChars pieces: by clause punctuation, then by words. */
function splitLong(sentence: string, maxChars: number): string[] {
  const s = sentence.trim();
  if (s.length <= maxChars) return [s];
  const clauses = s.split(CLAUSE_BREAK);
  const out: string[] = [];
  for (const c of clauses) {
    if (c.length <= maxChars) out.push(c);
    else out.push(...packWords(c, maxChars));
  }
  return out;
}

/**
 * Chunk `text` for streamed synthesis. Returns trimmed, non-empty chunks in speaking order. A
 * short/empty input returns at most one chunk. The first chunk is kept ≤ `firstChunkChars`.
 */
export function chunkForSynthesis(text: string, opts: ChunkOpts = {}): string[] {
  const maxChars = Math.max(20, opts.maxChars ?? 180);
  const firstMax = Math.max(20, Math.min(opts.firstChunkChars ?? 90, maxChars));
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  // 1) Sentences (keep end punctuation), each further split if it's over the cap.
  const sentences = clean.split(SENTENCE_BREAK);
  let pieces: string[] = [];
  for (const sent of sentences) pieces.push(...splitLong(sent, maxChars));

  // 2) Merge adjacent tiny pieces up to the cap so we don't over-fragment (but never merge ACROSS
  //    the first-chunk boundary — chunk 0 stays small for fast first audio).
  const merged: string[] = [];
  for (const p of pieces) {
    const isFirst = merged.length === 0;
    const cap = isFirst ? firstMax : maxChars;
    const last = merged[merged.length - 1];
    if (last !== undefined && merged.length > 1 && last.length + 1 + p.length <= maxChars) {
      merged[merged.length - 1] = last + ' ' + p;
    } else if (last !== undefined && merged.length === 1 && last.length + 1 + p.length <= firstMax) {
      merged[0] = last + ' ' + p; // still room in the small first chunk
    } else {
      void cap;
      merged.push(p);
    }
  }
  pieces = merged;

  // 3) Enforce the small first-chunk cap: if chunk 0 is too long, re-split it and prepend the head.
  if (pieces.length && pieces[0]!.length > firstMax) {
    const head = splitLong(pieces[0]!, firstMax);
    pieces = [...head, ...pieces.slice(1)];
  }
  return pieces.filter(Boolean);
}
