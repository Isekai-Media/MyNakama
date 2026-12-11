import { logger } from './logger.js';
import type { DaemonEvent } from './events.js';

type Listener = (event: DaemonEvent) => void;

/**
 * Tiny typed pub/sub. Single channel — all daemon events go through here and
 * subscribers filter on `event.type`. Synchronous fan-out; if a listener throws
 * we log + carry on so one bad subscriber can't poison the bus.
 */
export class EventBus {
  private listeners = new Set<Listener>();

  publish(event: DaemonEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch (err) {
        logger.warn({ err, type: event.type }, 'event listener threw');
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
