/**
 * The end-of-speech silence (`conversation.silenceMs`): how long the mic waits after the streamer's last recognised
 * words before the thought is sent as a turn. The default is 1500 ms (it was 3000), so a turn is sent sooner after
 * the streamer stops.
 *
 * Until then 3000 was the default and was written back on every save, so a stored 3000 says nothing about a choice:
 * it moves to the new default ONCE on load, and `silenceMigratedAt` records that the move ran, so a 3000 chosen in
 * Settings afterwards sticks (the once-only shape of `fillerAcks.ts`). Any other stored value is the streamer's and
 * is kept.
 */
import type { NakamaSettings } from './types.js';

type Conversation = NakamaSettings['conversation'];

/** The slider's range and step (Settings, Conversation) and the defaults, old and new. */
export const SILENCE_MS = { min: 500, max: 5000, default: 1500, oldDefault: 3000 } as const;

/** A stored or patched value inside the slider's range; anything unreadable is the default. */
export function clampSilenceMs(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : SILENCE_MS.default;
  return Math.min(SILENCE_MS.max, Math.max(SILENCE_MS.min, n));
}

/**
 * The stored conversation block after the one-time move to the new default, or null when it already ran. Every
 * unmarked install is marked, whatever its value; only the old default is changed.
 */
export function migrateSilenceOnce(stored: Partial<Conversation> | undefined, now: Date = new Date()): Partial<Conversation> | null {
  if (stored?.silenceMigratedAt) return null;
  const silenceMs = stored?.silenceMs === SILENCE_MS.oldDefault || stored?.silenceMs === undefined ? SILENCE_MS.default : stored.silenceMs;
  return { ...(stored ?? {}), silenceMs, silenceMigratedAt: now.toISOString() };
}
