import { MIC_EVENTS, MIC_WHY, type MicEvent, type MicEventLine, type MicWhy } from '@nakama/contracts/voice';
export { MIC_EVENT_ROUTE, MIC_EVENTS, MIC_WHY, type MicEvent, type MicEventLine, type MicWhy } from '@nakama/contracts/voice';

export const MIC_SENTENCE: Record<MicEvent, string> = {
  'mic.opened': 'The mic opened.',
  'mic.closed': 'The mic closed.',
  'speech.lost': 'The speech companion dropped; an open mic waits for it.',
  'speech.back': 'The speech companion is back; a waiting mic listens again.',
};

/**
 * The accepted-line cap on MIC_EVENT_ROUTE: a burst of MIC_EVENT_BURST lines, refilled at one line per
 * MIC_EVENT_REFILL_MS. A real mic writes a handful a minute (a player flapping every 5 s is two lines per 5 s);
 * a looping caller gets one burst and is then refused.
 */
export const MIC_EVENT_BURST = 20;
export const MIC_EVENT_REFILL_MS = 1000;
/** A token bucket over `now`: each call admits one line or refuses it. A clock step back mints nothing. */
export function micEventBudget(now: () => number = Date.now): () => boolean {
  let tokens = MIC_EVENT_BURST, at = now();
  return () => {
    const t = now();
    tokens = Math.min(MIC_EVENT_BURST, tokens + Math.max(0, t - at) / MIC_EVENT_REFILL_MS); at = t;
    if (tokens < 1) return false;
    tokens -= 1; return true;
  };
}
const PERSONA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DAY_MS = 86_400_000;
/** The posted event, or null: only the frozen names and reason words pass, and no other field is copied. */
export function parseMicEvent(body: unknown): MicEventLine | null {
  if (!body || typeof body !== 'object') return null;
  const { evt, why, persona, ms } = body as Record<string, unknown>;
  if (!(MIC_EVENTS as readonly unknown[]).includes(evt) || !(MIC_WHY as readonly unknown[]).includes(why)) return null;
  return {
    evt: evt as MicEvent, why: why as MicWhy,
    ...(typeof persona === 'string' && PERSONA_ID.test(persona) ? { persona } : {}),
    ...(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= DAY_MS ? { ms: Math.round(ms) } : {}),
  };
}
