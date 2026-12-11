/**
 * When a held conversation rolls over to a fresh session. The pool decides
 * (avatar/cliPool.ts); this file holds the numbers and the one thing the pool reads from outside: whether the companion
 * is speaking now.
 *
 * The budget, from K's soak curve (291 turns, one Codex thread; mean input tokens per turn, Codex's median turn time):
 * Q1 27.6k 1,984 ms; Q2 60.8k 2,230 ms; Q3 94.0k 3,250 ms; Q4 127.5k 3,208 ms. A fresh session's first turn holds
 * about 6.6k, plus the full rules and the carry. Rolling at 40k keeps every turn inside the first quarter's band
 * (mean about 25k), under Q2's mean where the time starts to climb; at about 470 tokens a turn it rolls every 55 to 60
 * turns, so the cost of a fresh start (one full-rules turn) is paid rarely.
 */
import { SPOKEN_UTTERANCE_TOPIC, spokenEndsAt, type SpokenUtterance } from '@nakama/contracts/voice';
import type { EventBus } from '../../../core/eventBus.js';

/** The held thread's input size (the last request's input tokens) at which it rolls over to a fresh session. */
export const ROLLOVER_INPUT_TOKENS = 40_000;
/** After a turn settles, how long the pool waits before it looks: the answer's first spoken line starts inside it. */
export const ROLLOVER_SPEECH_GRACE_MS = 1_500;

/** When each persona's companion stops speaking, as its spoken lines say (the voice's own estimate when a line has no
 *  end yet). A roll never starts before that. */
export class SpeakingClock {
  private readonly until = new Map<string, number>();
  private readonly unsubscribe: () => void;
  constructor(bus: Pick<EventBus, 'subscribe'>) {
    this.unsubscribe = bus.subscribe((event) => {
      if (event.type !== SPOKEN_UTTERANCE_TOPIC) return;
      const line = event as SpokenUtterance;
      const ends = spokenEndsAt(line);
      if (ends > (this.until.get(line.personaId) ?? 0)) this.until.set(line.personaId, ends);
    });
  }
  /** The time this persona's companion stops speaking; 0 when it never spoke. A role CLI's id (`<persona>.<role>`)
   *  reads as its persona's. */
  speakingUntil(personaId: string): number {
    return Math.max(this.until.get(personaId) ?? 0, this.until.get(personaId.split('.')[0]!) ?? 0);
  }
  dispose(): void { this.unsubscribe(); }
}
