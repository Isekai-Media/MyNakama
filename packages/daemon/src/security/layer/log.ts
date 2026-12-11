/**
 * The security layer's decision log: a bounded ring of what the layer dropped or held, with
 * its reason and the SANITIZED text only (the raw line is never stored), made Markdown-safe for
 * display or a note. A held line waits in a bounded queue and NEVER releases on its own: only
 * `release(id)` hands it back to its path, exactly once; `discard(id)` drops it. A full queue
 * discards its oldest line (never releases it). The HTTP routes read it through the contract's types.
 */
import { markdownSafe } from '../../memory/knowledge/markdownSafe.js';
import type { LayerEvaluation } from './check.js';
import type { LayerChannel, SecurityLayerConfig } from './contract.js';
import type { HeldLine, LayerLogEntry } from '@nakama/contracts/security';
export type { HeldLine, LayerLogEntry } from '@nakama/contracts/security';

/** How many decisions the log keeps (newest last). */
export const LAYER_LOG_CAPACITY = 200;
/** How many held lines wait for the streamer at most. */
export const LAYER_HELD_CAPACITY = 50;

/** What the call sites and the routes share: the live config and the one log. */
export interface SecurityLayerDeps {
  readonly config: () => SecurityLayerConfig;
  readonly log: SecurityLayerLog;
}

export class SecurityLayerLog {
  private entries: LayerLogEntry[] = [];
  /** id → the held line and the path it goes back to. A Map, so no outside id reaches a prototype. */
  private waiting = new Map<string, { entry: LayerLogEntry; path: () => void; onDiscard?: () => void }>();
  private seq = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** Log a decision (a drop, typically). The text comes from the layer's evaluation, so it is sanitized. */
  record(channel: LayerChannel, ev: LayerEvaluation): LayerLogEntry {
    const d = ev.decision;
    const entry: LayerLogEntry = Object.freeze({
      id: `L${++this.seq}`,
      at: this.now(),
      channel,
      kind: d.kind,
      ...(d.kind === 'allow' ? {} : { reason: d.reason }),
      text: markdownSafe(ev.text),
    });
    this.entries.push(entry);
    if (this.entries.length > LAYER_LOG_CAPACITY) this.entries.shift();
    return entry;
  }

  /** Park a held line. `path` is what release runs, once. Nothing here ever calls it on a timer.
   *  `onDiscard` runs once if the line is discarded instead (by the streamer or by a full queue). */
  hold(channel: LayerChannel, ev: LayerEvaluation & { decision: { kind: 'hold' } }, path: () => void, onDiscard?: () => void): HeldLine {
    const entry = this.record(channel, ev) as HeldLine;
    this.waiting.set(entry.id, { entry, path, onDiscard });
    if (this.waiting.size > LAYER_HELD_CAPACITY) {
      const oldest = this.waiting.keys().next().value;
      if (oldest !== undefined) this.discard(oldest);
    }
    return entry;
  }

  /** Hand a held line back to its path. True once; false for an unknown, released or discarded id. */
  release(id: string): boolean {
    const held = this.resolve(id, 'released');
    if (!held) return false;
    try {
      held.path();
    } catch {
      // The path reports its own failures; the hold is spent either way.
    }
    return true;
  }

  /** Drop a held line without running its path. */
  discard(id: string): boolean {
    const held = this.resolve(id, 'discarded');
    if (!held) return false;
    try {
      held.onDiscard?.();
    } catch {
      // The caller's sink reports its own failures; the hold is spent either way.
    }
    return true;
  }

  /** The decisions, oldest first; a copy of frozen entries. */
  list(): LayerLogEntry[] {
    return [...this.entries];
  }

  /** The lines waiting for the streamer, oldest first; a copy of frozen entries. */
  held(): HeldLine[] {
    return [...this.waiting.values()].map((w) => w.entry as HeldLine);
  }

  private resolve(id: string, how: 'released' | 'discarded'): { path: () => void; onDiscard?: () => void } | undefined {
    const held = typeof id === 'string' ? this.waiting.get(id) : undefined;
    if (!held) return undefined;
    this.waiting.delete(id);
    const i = this.entries.indexOf(held.entry);
    if (i >= 0) this.entries[i] = Object.freeze({ ...held.entry, resolved: how });
    return held;
  }
}
