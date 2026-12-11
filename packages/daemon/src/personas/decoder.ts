/**
 * Streaming state machine that pulls reply blocks out of a persona's CLI
 * stdout — BUILD §7. The persona's CLAUDE.md instructs the model to wrap
 * replies as:
 *
 *     🎤 Reply: <reply text> 🎤 End
 *     🎤 Skip: <reason>     🎤 End
 *
 * The decoder is shaped after an earlier Nakama prototype's voice decoder (proven across ~250
 * LOC + 20 unit tests) and handles five load-bearing edge cases the BUILD
 * doc enumerates:
 *
 *   1. Markers split across PTY chunks — we hold back a tail-prefix of the
 *      marker so the next chunk completes it.
 *   2. Multiple reply blocks per CLI turn — after a close marker we reset
 *      to `idle` and keep scanning the same input.
 *   3. ANSI noise around markers — strip CSI/OSC sequences before scanning.
 *   4. No close marker arrives — armed idle timer flushes the partial.
 *   5. Double-newline soft close — a `\n\n` while in a block is treated as
 *      a fallback close so older models that forget the marker still
 *      terminate.
 *
 * Configurable markers come from `persona.responseFormat`, so a user can
 * swap to plain text markers if their CLI dislikes emoji.
 */

const ANSI_REGEX =
  // eslint-disable-next-line no-control-regex
  /\x1b\][^\x07]*\x07|\x1b\[[\d;?]*[a-zA-Z]|\x1b[()][\w]/g;

// Cursor-forward (CUF, `ESC[<n>C`) and absolute cursor-position
// (CUP, `ESC[<row>;<col>H|f`). Claude Code's TUI renders inter-word spaces
// as CUF and soft-wraps long lines via CUP — so to recover the logical text
// these must become spaces, NOT be stripped (stripping joins words together).
// eslint-disable-next-line no-control-regex
const CUF_REGEX = /\x1b\[(?<columns>\d*)C/g;
// eslint-disable-next-line no-control-regex
const CUP_REGEX = /\x1b\[\d+;\d+[Hf]/g;

export type DecoderBlockKind = 'reply' | 'skip';

export interface DecoderBlock {
  kind: DecoderBlockKind;
  /** Stripped of markers and ANSI; whitespace-trimmed. */
  text: string;
  /** The same block with its own line breaks kept (each line folded and trimmed, empty lines dropped): read only for
   *  a last-line marker such as the Brain's ASKED line. `text` is unchanged by it. */
  lines?: string;
  /** Millisecond epoch the close marker landed (or idle-timer fired). */
  closedAt: number;
  /** True when this block was closed via the idle / double-newline fallback. */
  fallback: boolean;
  /** One-based opening-marker position in this decoder's normalized stream. */
  startOffset?: number;
  /** Exclusive end in raw PTY UTF-16 units, for slicing the module's raw tail. */
  endOffset?: number;
}

interface DecoderOptions {
  openMarker: string;
  closeMarker: string;
  skipMarker: string;
  /** Fires once per closed block. */
  onBlock: (block: DecoderBlock) => void;
  /**
   * Optional. If set and the decoder is in a block this long without new
   * data, the partial is flushed as a fallback block. Default: 30s.
   */
  idleTimeoutMs?: number;
  /**
   * Whether the stream is a screen that repaints (a PTY brain's TUI). There a reply block already delivered can
   * arrive again at fresh offsets, so a reply with the same text is dropped. Default: true. False for a stream of
   * finished answers (a turn brain: one process per turn), where the same words twice are two answers.
   */
  repaints?: boolean;
}

type State = 'idle' | 'in-reply' | 'in-skip';

export class ReplyDecoder {
  private state: State = 'idle';
  /** Carryover for markers split across chunks. */
  private pending = '';
  private pendingEnds: number[] = [];
  /** Carryover for an ANSI escape split across chunks (before normalize). */
  private pendingRaw = '';
  /** Accumulated text of the current block (no markers, no ANSI). */
  private buffer = '';
  /** Last meaningful char — used for double-newline soft close detection. */
  private lastChar = '';
  private streamOffset = 0;
  private rawOffset = 0;
  private blockStartOffset = 0;
  private emittedReplies = new Set<string>();

  get offset(): number { return this.streamOffset; }
  /** Idle timer; cancelled whenever new data arrives. */
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private opts: DecoderOptions) {}

  /** Feed a raw PTY chunk. Fires onBlock per closed reply/skip. */
  feed(chunk: string): void {
    if (chunk.length === 0) return;
    // Hold back a trailing partial ANSI escape so e.g. `…the\x1b` | `[1C ways`
    // isn't mangled into `the[1Cways` — the escape must be normalized whole.
    const raw = this.pendingRaw + chunk;
    const rawStart = this.rawOffset - this.pendingRaw.length;
    this.rawOffset += chunk.length;
    const split = raw.search(/\x1b(?:\[[\d;?]*)?$/);
    let head = raw;
    if (split !== -1) {
      head = raw.slice(0, split);
      this.pendingRaw = raw.slice(split);
    } else {
      this.pendingRaw = '';
    }
    if (head.length === 0) return;

    // Normalize — cursor-forward/position escapes become spaces (they ARE
    // spaces in Claude Code's rendering), other ANSI is stripped, so the
    // marker scan + buffer accumulate clean text with word spacing intact.
    const { text: normalized, ends } = normalizeWithOffsets(head, rawStart);
    const baseOffset = this.streamOffset - this.pending.length;
    this.streamOffset += normalized.length;
    const cleaned = this.pending + normalized;
    const rawEnds = this.pendingEnds.concat(ends);
    this.pending = '';
    this.pendingEnds = [];

    this.scan(cleaned, baseOffset, rawEnds);
  }

  private scan(cleaned: string, baseOffset: number, rawEnds: number[]): void {
    let i = 0;
    while (i < cleaned.length) {
      if (this.state === 'idle') {
        const idx = this.findEarliestMarker(cleaned, i);
        if (idx === null) {
          // No marker in remaining input. Hold back a tail-prefix of any
          // known marker so the next chunk can complete it.
          this.pending = takeMarkerTailPrefix(cleaned.slice(i), [
            this.opts.openMarker,
            this.opts.skipMarker,
          ]);
          this.pendingEnds = rawEnds.slice(cleaned.length - this.pending.length);
          return;
        }
        // Found an open / skip marker.
        this.blockStartOffset = baseOffset + idx.pos + 1;
        if (idx.kind === 'open') {
          this.state = 'in-reply';
          this.buffer = '';
          this.lastChar = '';
          this.armIdleTimer();
          i = idx.pos + this.opts.openMarker.length;
        } else {
          this.state = 'in-skip';
          this.buffer = '';
          this.lastChar = '';
          this.armIdleTimer();
          i = idx.pos + this.opts.skipMarker.length;
        }
        continue;
      }

      // In a block. Two close paths:
      //   (a) Explicit close marker at i.
      //   (b) Double-newline soft close (only meaningful inside `in-reply`;
      //       a skip block is usually a short reason that ends with the
      //       explicit close).
      const closeAt = cleaned.indexOf(this.opts.closeMarker, i);
      const remaining = cleaned.slice(i);
      const tailPrefix = takeMarkerTailPrefix(remaining, [this.opts.closeMarker]);

      if (closeAt === -1) {
        // No full close marker. Consume up to (length - tailPrefix), buffer it.
        const consumeEnd = cleaned.length - tailPrefix.length;
        for (let j = i; j < consumeEnd; j++) {
          const ch = cleaned[j]!;
          if (this.state === 'in-reply' && ch === '\n' && this.lastChar === '\n') {
            // Soft close fallback.
            this.fireBlock('reply', true, rawEnds[j]!);
            this.state = 'idle';
            this.lastChar = '';
            i = j + 1;
            // We must re-enter the outer loop's idle branch — continue.
            // Re-set i so the outer while continues from j+1.
            return this.scan(cleaned.slice(j + 1), baseOffset + j + 1, rawEnds.slice(j + 1));
          }
          this.buffer += ch;
          if (ch !== '\r') this.lastChar = ch;
        }
        this.pending = tailPrefix;
        this.pendingEnds = rawEnds.slice(consumeEnd);
        this.armIdleTimer();
        return;
      }

      // Full close marker found. Append everything up to it, then transition.
      for (let j = i; j < closeAt; j++) {
        const ch = cleaned[j]!;
        this.buffer += ch;
        if (ch !== '\r') this.lastChar = ch;
      }
      this.fireBlock(this.state === 'in-reply' ? 'reply' : 'skip', false,
        rawEnds[closeAt + this.opts.closeMarker.length - 1]!);
      this.state = 'idle';
      this.lastChar = '';
      i = closeAt + this.opts.closeMarker.length;
    }
  }

  /** Cleanup — cancel any armed idle timer. */
  dispose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private fireBlock(kind: DecoderBlockKind, fallback: boolean, endOffset: number): void {
    this.cancelIdleTimer();
    // Collapse all whitespace (terminal soft-wrap newlines + alignment
    // spaces) into single spaces so the reply is one clean line — Twitch
    // messages are single-line, and embedded \n would split the post.
    const text = this.buffer.replace(/\s+/g, ' ').trim();
    const lines = this.buffer.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    this.buffer = '';
    // A full-screen TUI repaint can repeat old blocks at fresh stream offsets. A stream that never repaints
    // (opts.repaints false) has no such copies: every block is an answer.
    if (kind === 'reply' && (this.opts.repaints ?? true)) {
      if (this.emittedReplies.has(text)) return;
      this.emittedReplies.add(text);
    }
    try {
      this.opts.onBlock({ kind, text, lines, closedAt: Date.now(), fallback, startOffset: this.blockStartOffset, endOffset });
    } catch {
      /* don't let listener errors break the decoder */
    }
  }

  private armIdleTimer(): void {
    this.cancelIdleTimer();
    const timeout = this.opts.idleTimeoutMs ?? 30_000;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.state === 'in-reply' || this.state === 'in-skip') {
        const kind: DecoderBlockKind = this.state === 'in-reply' ? 'reply' : 'skip';
        this.fireBlock(kind, true, this.rawOffset);
        this.state = 'idle';
        this.lastChar = '';
      }
    }, timeout);
  }

  private cancelIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  /** Find the earliest open or skip marker at or after `from`. */
  private findEarliestMarker(
    s: string,
    from: number,
  ): { pos: number; kind: 'open' | 'skip' } | null {
    const openAt = s.indexOf(this.opts.openMarker, from);
    const skipAt = s.indexOf(this.opts.skipMarker, from);
    if (openAt === -1 && skipAt === -1) return null;
    if (openAt === -1) return { pos: skipAt, kind: 'skip' };
    if (skipAt === -1) return { pos: openAt, kind: 'open' };
    return openAt <= skipAt
      ? { pos: openAt, kind: 'open' }
      : { pos: skipAt, kind: 'skip' };
  }
}

export function stripAnsi(s: string): string {
  return s.replace(ANSI_REGEX, '');
}

// Keep normalized marker coordinates separate from raw screen coordinates.
// Every generated space maps to the end of its whole cursor escape; carry only
// the current chunk and any split marker, never a session-sized offset table.
const NORMALIZATION_TOKEN = new RegExp(
  `(?<forward>${CUF_REGEX.source})|(?<position>${CUP_REGEX.source})|${ANSI_REGEX.source}|[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]`, 'g');

function normalizeWithOffsets(input: string, rawStart: number): { text: string; ends: number[] } {
  let text = '';
  const ends: number[] = [];
  let cursor = 0;
  const appendPlain = (until: number) => {
    text += input.slice(cursor, until);
    for (; cursor < until; cursor++) ends.push(rawStart + cursor + 1);
  };
  for (const match of input.matchAll(NORMALIZATION_TOKEN)) {
    appendPlain(match.index!);
    cursor += match[0].length;
    const spaces = match.groups?.forward
      ? Math.max(1, Number(match.groups.columns || '1'))
      : match.groups?.position ? 1 : 0;
    const replacement = ' '.repeat(spaces);
    text += replacement;
    for (let i = 0; i < replacement.length; i++) ends.push(rawStart + cursor);
  }
  appendPlain(input.length);
  return { text, ends };
}

/**
 * Return the longest suffix of `s` that is a proper prefix of any of the
 * supplied markers. Used to hold back potential partial markers across
 * chunk boundaries.
 */
function takeMarkerTailPrefix(s: string, markers: string[]): string {
  let best = '';
  for (const marker of markers) {
    const maxLen = Math.min(marker.length - 1, s.length);
    for (let len = maxLen; len > 0; len--) {
      if (s.endsWith(marker.slice(0, len))) {
        if (len > best.length) best = s.slice(s.length - len);
        break; // can't get longer for THIS marker
      }
    }
  }
  return best;
}
