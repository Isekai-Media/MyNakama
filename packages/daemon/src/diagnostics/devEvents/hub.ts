import { randomBytes } from 'node:crypto';
import { devEvent, type DevEvent, type DevEventCode } from '@nakama/contracts/devEvents';
import { logger } from '../../core/logger.js';

/** Where an instrumented path emits. With the flag off nothing is composed and the path emits nowhere. */
export interface DevEventSink { emit(code: DevEventCode, trace: string): void }

/** A fresh trace id: random, so it carries nothing about the turn. */
export const mintTrace = (): string => `t-${randomBytes(6).toString('hex')}`;

/** How many events the port replays to a reader that attaches late. */
const DEV_EVENT_RING = 200;

/** The flag-on sink: one log line per event (the run's log lines), a bounded ring, and the port's live readers. */
export class DevEventHub implements DevEventSink {
  private readonly ring: DevEvent[] = [];
  private readonly readers = new Set<(event: DevEvent) => void>();
  constructor(private readonly now: () => number = Date.now) {}
  emit(code: DevEventCode, trace: string): void {
    const event = devEvent(code, trace, this.now());
    this.ring.push(event);
    if (this.ring.length > DEV_EVENT_RING) this.ring.shift();
    logger.info({ devEvent: event }, `dev event ${event.code} ${event.service} ${event.state} ${event.trace}`);
    // A reader is a watcher: one that throws is logged and skipped, never thrown into the turn or hearing it watches.
    for (const reader of this.readers) {
      try { reader(event); }
      catch (error) { logger.warn({ err: String(error) }, 'dev event reader failed'); }
    }
  }
  /** How many live readers are attached (the port caps them). */
  get readerCount(): number { return this.readers.size; }
  recent(): DevEvent[] { return [...this.ring]; }
  subscribe(reader: (event: DevEvent) => void): () => void {
    this.readers.add(reader);
    return () => { this.readers.delete(reader); };
  }
}
