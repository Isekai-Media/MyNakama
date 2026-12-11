/**
 * THE RETURN PATH'S DRIVER (contracts/src/returnPath.ts, docs/brain/return-path.md). A helper's result waits in the Brain's
 * inbox (`BrainBus.result`) and wakes a turn: this asks the conversation for that turn, as the sender's seat at the
 * gate. A turn that spoke nothing leaves the result waiting; it is tried again every `RESULT_RETRY_MS`, at most
 * `RESULT_TRIES_MAX` times in a row, and the streamer's next spoken turn carries it meanwhile. No seat is named here.
 */
import type { HelperRoleId } from '@nakama/contracts/agents';
import { RESULT_RETRY_MS, RESULT_TRIES_MAX, type ResultTurnOutcome } from '@nakama/contracts/returnPath';

interface ReturnPathDeps {
  /** The bus's wake: told the sender each time a result waits. Returns the unsubscribe. */
  onResult: (listener: (from: HelperRoleId) => void) => () => void;
  /** How many results still wait. */
  waiting: () => number;
  /** One result turn at the gate, as `from`'s turn. */
  turn: (from: HelperRoleId) => Promise<ResultTurnOutcome>;
  retryMs?: number;
  triesMax?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  log?: (fields: Record<string, unknown>, message: string) => void;
}

export class ReturnPath {
  private running = false;
  private again: HelperRoleId | null = null;
  private tries = 0;
  private timer: unknown = null;
  private readonly off: () => void;

  constructor(private readonly deps: ReturnPathDeps) {
    this.off = deps.onResult((from) => { this.tries = 0; void this.run(from); });
  }

  stop(): void {
    this.off();
    if (this.timer !== null) (this.deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }

  /** One turn at a time: a result that lands while a turn runs is carried by it or by the one right after. */
  private async run(from: HelperRoleId): Promise<void> {
    if (this.running) { this.again = from; return; }
    this.running = true;
    let outcome: ResultTurnOutcome = 'unanswered';
    try { outcome = await this.deps.turn(from); } catch { outcome = 'unanswered'; }
    finally { this.running = false; }
    if (this.deps.waiting() <= 0) { this.tries = 0; this.again = null; return; }
    const next = this.again ?? from;
    this.again = null;
    if (outcome === 'answered') { this.tries = 0; void this.run(next); return; }
    if (++this.tries >= (this.deps.triesMax ?? RESULT_TRIES_MAX)) {
      this.deps.log?.({ evt: 'return-path.gave-up', from: next, tries: this.tries }, "A helper's result found no turn: it waits for the streamer's next spoken turn.");
      return;
    }
    if (this.timer !== null) return;
    this.timer = (this.deps.setTimer ?? setTimeout)(() => { this.timer = null; void this.run(next); }, this.deps.retryMs ?? RESULT_RETRY_MS);
  }
}
