/**
 * THE REPLY HOLD (2026-12-10). The daemon speaks a conversation reply phrase by phrase, one `say` and one caption each,
 * and sends the same reply whole once (`replyLine`, with the captions that speak it). A page with a reply panel shows
 * the whole reply; this decides which captions it already holds and when the reply is over:
 *
 * - while a reply is held, its own captions do not reach the panel (the panel already shows them, whole);
 * - the reply is over when its LAST caption ends (spoken, failed, or shown muted), or at once when it has none, or when
 *   its last caption already ended before the whole line came (a reply spoken while the brain was still writing);
 * - any other line (a caption that is not the reply's, an idle thought) takes the panel, as every new line does, and
 *   ends the hold. A cut (`silence`) ends it too (the renderer calls `release`).
 *
 * Pure: no timer, no DOM. The renderer owns the panel hook and the quiet safety.
 */

/** Released when the held reply's lines go quiet this long (a lost `say` never ends): the panel's own hold then runs. */
export const REPLY_HOLD_QUIET_MS = 60_000;
/** Caption ends remembered since the spoken turn began, for a reply line that arrives after some of its lines ended. */
const ENDED_KEPT = 64;

export class ReplyHold {
  private spoken: Set<string> | null = null;
  private last: string | null = null;
  /** How many times the last caption is still to end (a reply may say the same short line twice). */
  private lastLeft = 0;
  private ended: string[] = [];

  /** A reply is held: the panel shows it whole and its captions stay off the panel. */
  get holding(): boolean {
    return this.spoken !== null;
  }

  /** A new spoken turn began: the ends remembered before it belong to earlier replies. */
  turn(): void {
    this.ended = [];
  }

  /**
   * A reply line came. Holds it, and answers whether its speech is already over (nothing spoken, or its last caption
   * already ended as many times as the reply says it): then nothing is held and the caller clears the panel at once.
   */
  open(spoken: readonly string[]): boolean {
    const lines = spoken.map((line) => line.trim()).filter(Boolean);
    const last = lines[lines.length - 1] ?? null;
    this.spoken = new Set(lines);
    this.last = last;
    this.lastLeft = last === null ? 0 : count(lines, last) - count(this.ended, last);
    if (this.lastLeft > 0) return false;
    this.release();
    return true;
  }

  /** A caption is about to show. True: it is a line of the held reply. Any other line ends the hold and is shown. */
  owns(caption: string): boolean {
    if (!this.spoken) return false;
    if (this.spoken.has(caption.trim())) return true;
    this.release();
    return false;
  }

  /** A caption ended. True: it was the held reply's last line, the reply is over, and the hold is released. */
  end(caption: string): boolean {
    const line = caption.trim();
    this.ended.push(line);
    if (this.ended.length > ENDED_KEPT) this.ended.shift();
    if (!this.spoken || line !== this.last) return false;
    this.lastLeft -= 1;
    if (this.lastLeft > 0) return false;
    this.release();
    return true;
  }

  /** Nothing is held. */
  release(): void {
    this.spoken = null;
    this.last = null;
    this.lastLeft = 0;
  }
}

function count(list: readonly string[], line: string): number {
  return list.reduce((n, item) => (item === line ? n + 1 : n), 0);
}
