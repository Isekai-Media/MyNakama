import type { SilentReply } from '@nakama/contracts/voice';
import { STRIP_REPLIES_MAX, type StripReply } from './spokenStrip.ts';
/** A full text-only reply replaces its partial heard version, with no fabricated spoken event. */
export function withSilentReplies(spoken: readonly StripReply[], silent: readonly SilentReply[]): StripReply[] {
  const merged = new Map(spoken.map(reply => [reply.replyId, reply]));
  for (const reply of silent) {
    const previous = merged.get(reply.replyId);
    merged.set(reply.replyId, { replyId: reply.replyId, personaId: reply.personaId, source: reply.source,
      startedAt: previous?.startedAt ?? reply.at, phrases: [{ phraseIndex: 0, text: reply.text }] });
  }
  return [...merged.values()].sort((a, b) => a.startedAt - b.startedAt).slice(-STRIP_REPLIES_MAX);
}
