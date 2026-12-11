/**
 * The voice's part of the spool-up on the Personas card: the spool-up reads ready only once the voice is heard.
 * `waiting` from a real On (`on`, called where the spool-up starts) until the
 * conversation voice of that persona really starts speaking: the first `spoken.utterance` with source
 * `conversation`, which the hub emits only when a phrase's audio starts playing. `off` when that persona stops or
 * errors. Read by `GET /api/brain/load` as `voice`. It listens only; it never speaks or starts anything.
 */
import { SPOKEN_UTTERANCE_TOPIC } from '@nakama/contracts/voice';
import type { VoiceSpool } from '@nakama/contracts/brain';
import type { EventBus } from '../core/eventBus.js';

export class VoiceFirstLine {
  private current: VoiceSpool = 'off';
  private persona: string | null = null;
  private readonly stop: () => void;

  constructor(bus: Pick<EventBus, 'subscribe'>) {
    this.stop = bus.subscribe((event) => {
      if (!this.persona) return;
      if (event.type === SPOKEN_UTTERANCE_TOPIC) {
        if (this.current === 'waiting' && event.source === 'conversation' && event.personaId === this.persona) this.current = 'spoke';
        return;
      }
      if (event.type === 'persona.state' && event.personaId === this.persona && (event.state === 'stopped' || event.state === 'error')) {
        this.current = 'off';
        this.persona = null;
      }
    });
  }

  /** A real On of `personaId`: the voice has not spoken yet. */
  on(personaId: string | undefined): void {
    if (!personaId) return;
    this.persona = personaId;
    this.current = 'waiting';
  }

  /** The warm-up of `personaId` failed or spoke nowhere (no window, dropped): stop waiting for a line that will not
   *  come. `off` while the persona stays on, so the card shows its own warm-up line instead of "waiting" for good. */
  silent(personaId: string | undefined): void {
    if (!personaId || personaId !== this.persona || this.current !== 'waiting') return;
    this.current = 'off';
  }

  state(): VoiceSpool {
    return this.current;
  }

  dispose(): void {
    this.stop();
  }
}
