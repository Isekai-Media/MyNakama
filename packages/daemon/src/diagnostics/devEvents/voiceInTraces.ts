import { mintTrace } from './hub.js';

/** How long a heard sentence waits for the page to post it as a turn. */
export const HEARD_TTL_MS = 60_000;
/** How many heard sentences are kept for the join. */
export const HEARD_KEPT = 8;

/** How a turn found its trace: the page echoed it, its text matched a heard sentence, or neither (a fresh trace). */
type TraceJoin = 'echo' | 'text' | 'none';

const norm = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The voice-in trace join. The trace is minted when the hearing worker returns a sentence's final text and, with dev
 * events on, rides back to the page on that transcribe result. The page posts its thought (its finals joined with
 * spaces) as the turn and echoes the trace of the thought's last final. The join prefers that echo: a trace this join
 * minted and still holds is exact, whatever the words. A missing or unknown echo falls back to the text: the turn
 * takes the trace of the newest heard sentence its text ends with. Neither = a fresh trace (`TURN_UNJOINED`).
 * The text is held in memory for the join only (never logged, never in an event), at most `HEARD_KEPT` lines. A join
 * forgets the matched line and the earlier lines that are words of this same turn (the thought's earlier finals), and
 * nothing else: another session's sentence still waiting for its own post keeps its trace, whatever the order the
 * posts arrive in. The minute is enforced lazily: an expired line is dropped at the next `heard` or `turn` call.
 */
export class VoiceInTraces {
  private heardLines: { text: string; trace: string; at: number }[] = [];
  constructor(private readonly now: () => number = Date.now) {}
  heard(text: string): string {
    const trace = mintTrace(), at = this.now(), line = norm(text);
    this.prune(at);
    if (line) this.heardLines.push({ text: line, trace, at });
    if (this.heardLines.length > HEARD_KEPT) this.heardLines.shift();
    return trace;
  }
  /** The trace this turn carries: the echoed one when this join still holds it, else the text's, else a fresh one. */
  turn(text: string, echoed?: unknown): { trace: string; joined: boolean; by: TraceJoin } {
    this.prune(this.now());
    const exact = typeof echoed === 'string' ? this.heardLines.findIndex(line => line.trace === echoed) : -1;
    const turn = norm(text);
    if (exact >= 0) return this.take(exact, turn, 'echo');
    for (let i = this.heardLines.length - 1; i >= 0; i--) {
      const line = this.heardLines[i]!;
      if (turn === line.text || turn.endsWith(` ${line.text}`)) return this.take(i, turn, 'text');
    }
    return { trace: mintTrace(), joined: false, by: 'none' };
  }
  get size(): number { return this.heardLines.length; }
  /**
   * Join line `i`. The thought's earlier finals (earlier lines whose words come before the matched final in this
   * turn) go with it, so none can join a later turn; any other earlier line (another session's, even the same words)
   * stays for its own post.
   */
  private take(i: number, turn: string, by: 'echo' | 'text'): { trace: string; joined: true; by: TraceJoin } {
    const { trace, text } = this.heardLines[i]!;
    const before = ` ${turn.endsWith(text) ? turn.slice(0, turn.length - text.length) : turn} `;
    this.heardLines = this.heardLines.filter((line, j) => j > i || (j < i && !before.includes(` ${line.text} `)));
    return { trace, joined: true, by };
  }
  private prune(at: number): void { this.heardLines = this.heardLines.filter(line => at - line.at <= HEARD_TTL_MS); }
}
