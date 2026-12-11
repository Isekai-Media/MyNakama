import type { VoiceOutputSnapshot } from '../api/voiceOutput.ts';
import type { TalkSnapshot } from './talkController.ts';

/** "Listen" is a live connection only while the persona's conversation is on: the mic listening to a running persona
 *  (2026-11-14). The voice player's socket is open whenever the app window is, so it is never the evidence. */
export function listenLive(talk: Pick<TalkSnapshot, 'micOn' | 'gate'>): boolean {
  return talk.micOn && talk.gate.running;
}

export function outputLabel(state: VoiceOutputSnapshot | null, localId?: string): string {
  if (!state) return 'nowhere — connection unknown';
  if (!state.recipients.length) return 'nowhere — no ready output';
  const desk = state.recipients.find(c => c.source === 'listen');
  const obs = state.recipients.some(c => c.source === 'overlay');
  const local = desk ? desk.id === localId ? 'here' : 'in another window' : '';
  const where = desk && obs ? `${local} and through OBS` : desk ? local : obs ? 'through OBS' : `through ${state.recipients[0]!.source}`;
  const reason = state.choice === 'here' ? 'Here has no ready player' : state.choice === 'obs' ? 'no OBS page connected' : 'one or both selected outputs unavailable';
  return `playing ${where}${state.fallback ? ` — fallback: ${reason}` : ''}`;
}
