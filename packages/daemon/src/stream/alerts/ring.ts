/**
 * AlertRing: a bounded history of every `alert` on the bus, for the Streamer section's events panel
 * and `GET /api/alerts`. In memory only, so a daemon restart empties it. It keeps `test`, so a reader
 * can tell a test from a real alert. An alert the security layer held or dropped never reaches the
 * bus, so it is not here either.
 */
import type { EventBus } from '../../core/eventBus.js';
import type { AlertEvent } from '../../core/events.js';

export const MAX_ALERTS = 500;

export class AlertRing {
  private ring: AlertEvent[] = [];
  /** Ends the subscription. */
  readonly stop: () => void;

  constructor(bus: Pick<EventBus, 'subscribe'>, private readonly cap: number = MAX_ALERTS) {
    this.stop = bus.subscribe((event) => {
      if (event.type !== 'alert') return;
      this.ring.push(event);
      if (this.ring.length > this.cap) this.ring.shift();
    });
  }

  /** The newest `limit` alerts, oldest first, in a fresh array. */
  recent(limit: number = this.cap): AlertEvent[] {
    if (limit <= 0) return [];
    return this.ring.slice(-limit);
  }
}
