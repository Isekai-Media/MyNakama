import type { MicWantedBody, MicWantedSnapshot } from '@nakama/contracts/voice';
export { MIC_WANTED_EVENTS, MIC_WANTED_ROUTE, parseMicWantedBody, type MicWantedSnapshot } from '@nakama/contracts/voice';

/**
 * The mic's wanted state for this launch (contract in `@nakama/contracts/voice`). Starts off and is
 * never saved: the page owns the mic and no mic opens by itself at launch. A set equal to the state is no change (no
 * seq, no listener call), so a page's report that only confirms what it obeyed is silent.
 */
export class MicWanted {
  private state: MicWantedSnapshot = { on: false, seq: 0 };
  private readonly listeners = new Set<(state: MicWantedSnapshot) => void>();

  snapshot(): MicWantedSnapshot {
    return { ...this.state };
  }

  /** The state after the set; `changed` false = it already was. */
  set(body: MicWantedBody): { state: MicWantedSnapshot; changed: boolean } {
    if (body.on === this.state.on) return { state: this.snapshot(), changed: false };
    this.state = { on: body.on, seq: this.state.seq + 1, ...(body.origin ? { origin: body.origin } : {}) };
    const state = this.snapshot();
    for (const listener of [...this.listeners]) {
      try { listener(state); } catch { /* one broken listener never stops the others */ }
    }
    return { state, changed: true };
  }

  subscribe(listener: (state: MicWantedSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
