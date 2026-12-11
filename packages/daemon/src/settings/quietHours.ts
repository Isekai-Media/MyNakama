import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';
import type { AvatarHub } from '../avatar/hub.js';
import type { QuietHours } from './companionPrefs.js';

const MINUTES_PER_HOUR = 60;

function minutes(clock: string): number {
  const [h, m] = clock.split(':').map(Number);
  return (h ?? 0) * MINUTES_PER_HOUR + (m ?? 0);
}

/** Is local time `now` inside the window? The start is inside, the end is not; an end before the
 *  start wraps past midnight; an empty window is never quiet. */
export function isQuietAt(quiet: QuietHours, now: Date): boolean {
  if (!quiet.enabled) return false;
  const start = minutes(quiet.start);
  const end = minutes(quiet.end);
  if (start === end) return false;
  const t = now.getHours() * MINUTES_PER_HOUR + now.getMinutes();
  return start < end ? t >= start && t < end : t >= start || t < end;
}

/** The event types the companion does not react to while it rests. */
const RESTING_EVENTS: ReadonlySet<DaemonEvent['type']> = new Set(['alert']);

/**
 * A view of the bus for a consumer that reacts unprompted (the avatar brain): while quiet, it
 * does not see stream alerts. Everything else, and publishing, goes straight to the real bus.
 */
class QuietBusView extends EventBus {
  constructor(private readonly inner: EventBus, private readonly quiet: () => boolean) {
    super();
  }

  override publish(event: DaemonEvent): void {
    this.inner.publish(event);
  }

  override subscribe(listener: (event: DaemonEvent) => void): () => void {
    return this.inner.subscribe((event) => {
      if (RESTING_EVENTS.has(event.type) && this.quiet()) return;
      listener(event);
    });
  }
}

export function quietBusView(bus: EventBus, quiet: () => boolean): EventBus {
  return new QuietBusView(bus, quiet);
}

/**
 * A view of the avatar hub for the idle-thought director: while quiet, a new thought bubble is
 * dropped (hiding one still goes through). Every other member is the real hub's.
 */
export function quietHubView(hub: AvatarHub, quiet: () => boolean): AvatarHub {
  return new Proxy(hub, {
    get(target, prop) {
      if (prop === 'send') {
        // Every argument goes on: the second is a say's spoken tag (persona and source), which the hub keys its
        // spoken.utterance on (avatar/hub.ts speakPhrase). Dropping it kept idle thoughts off the Chat page.
        return (...args: Parameters<AvatarHub['send']>) => {
          const [cmd] = args;
          if (cmd.cmd === 'think' && 'on' in cmd && cmd.on && quiet()) return;
          target.send(...args);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
