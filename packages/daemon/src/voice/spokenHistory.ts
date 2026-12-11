/**
 * The daemon's short memory of what the companion was heard saying, so a page that reloads can catch up:
 * every `spoken.utterance`, all five sources, off the bus (filtering is the consumer's). In memory only and
 * bounded: a daemon restart empties it. Read through `GET /api/voice/utterances`.
 */
import type { EventBus } from '../core/eventBus.js';
import { SPOKEN_HISTORY_MAX, SPOKEN_UTTERANCE_TOPIC, type SpokenUtterance } from './utterance.js';

export class SpokenHistory {
  private readonly rows: SpokenUtterance[] = [];

  constructor(bus: EventBus) {
    bus.subscribe((e) => {
      if (e.type !== SPOKEN_UTTERANCE_TOPIC) return;
      this.rows.push(e);
      if (this.rows.length > SPOKEN_HISTORY_MAX) this.rows.shift();
    });
  }

  /** The newest `limit` phrases, oldest first. A copy: a limit below 1 or not a number is no rows. */
  recent(limit = SPOKEN_HISTORY_MAX): readonly SpokenUtterance[] {
    return limit >= 1 ? this.rows.slice(-Math.floor(limit)) : [];
  }
}
