/**
 * A small piece of the chat path's say road. (Its other piece, the streamer names book, had no reader and was
 * removed with the old chat turn.)
 *
 * STREAMER FIRST: the turn gate (`brain/bus.ts` `TurnGate`) already lets the streamer's sentence take the next
 * Brain turn, but a chat reply is said AFTER its turn leaves the gate. So a chat reply whose turn ended while the
 * streamer's sentence waited was spoken before his answer (a replay found it: `streamer-first`). `StreamerFirstGate` wraps the
 * gate: it counts the streamer's turns waiting or in flight, and `clear()` resolves once none is. A Brain chat reply
 * is said only after `clear()`, so it is queued on the say FIFO behind every line of his answer (his answer's lines
 * are handed to the say path inside his turn). Bounded by `STREAMER_FIRST_MAX_WAIT_MS`: a hung turn never holds chat
 * forever. Docs: docs/brain/README.md.
 */
import { STREAMER } from '@nakama/contracts/brain';

/** A chat reply waits at most this long for the streamer's turns to clear, then is said. */
export const STREAMER_FIRST_MAX_WAIT_MS = 60_000;

type Gate = { run<T>(who: string, turn: () => Promise<T>): Promise<T> };

export class StreamerFirstGate {
  private streamer = 0;
  private waiters: Array<() => void> = [];

  constructor(private readonly gate: Gate, private readonly maxWaitMs = STREAMER_FIRST_MAX_WAIT_MS) {}

  run<T>(who: string, turn: () => Promise<T>): Promise<T> {
    if (who !== STREAMER) return this.gate.run(who, turn);
    this.streamer++;
    return this.gate.run(who, turn).finally(() => {
      if (--this.streamer > 0) return;
      const go = this.waiters;
      this.waiters = [];
      for (const w of go) w();
    });
  }

  /** True while a streamer turn waits at the gate or runs. */
  get busy(): boolean { return this.streamer > 0; }

  /** Resolves at once when no streamer turn waits or runs; else when the last one ends, or after the bound. */
  clear(): Promise<void> {
    if (this.streamer === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, this.maxWaitMs);
      function done(): void { clearTimeout(timer); resolve(); }
      this.waiters.push(done);
    });
  }
}
