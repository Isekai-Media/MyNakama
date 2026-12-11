/**
 * Thinking out loud (`conversation.fillerAcks`: "Hmm, let me think" spoken before a slow reply) is OFF unless the
 * streamer turned it on. Until 2026-11-16 the default was on and was written back on every save, so a stored `true`
 * says nothing about a choice: it is turned off ONCE on load, and `fillerAcksResetAt` records that the reset ran, so a
 * later re-enable in Settings sticks (the once-only shape of `knowledge.migratedAt`).
 */
import type { NakamaSettings } from './types.js';

type Conversation = NakamaSettings['conversation'];

/** On only when the stored value is `true`; a missing value is off. */
export function fillerAcksOn(settings: Pick<NakamaSettings, 'conversation'>): boolean {
  return settings.conversation?.fillerAcks === true;
}

/**
 * The stored conversation block after the one-time reset, or null when the reset already ran (nothing to change).
 * Every unmarked install is marked, whatever its value, so an "on" chosen after today is never taken back.
 */
export function resetFillerAcksOnce(stored: Partial<Conversation> | undefined, now: Date = new Date()): Partial<Conversation> | null {
  if (stored?.fillerAcksResetAt) return null;
  return { ...(stored ?? {}), fillerAcks: false, fillerAcksResetAt: now.toISOString() };
}
