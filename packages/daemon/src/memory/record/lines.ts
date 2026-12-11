/**
 * One saved row as a line a person reads: when, who, its kind, its words. Shared by the Memory section's routes and
 * the generated stream page, so both name a line the same way. A hidden line's words and name are left out unless the
 * caller opts in (the hidden-chat rule). The text is saved text: data, whatever it holds.
 */
import type { MemoryEntry } from './reader.js';
import type { RecordLine, RecordLineKind } from '@nakama/contracts/memory';
export type { RecordLine, RecordLineKind } from '@nakama/contracts/memory';

/** Who a mic sentence is from while the user has not said what to call them (Settings › General, the name). */
export const STREAMER_NAME = 'Streamer';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * `userName`: the name the user asked to be called, cleaned (`settings/facts.ts` `normalizeUserName`), or null. A mic
 * line is named with it when it is read, so every saved mic row, old or new, reads under the name the user chose and
 * no saved row is rewritten. A reply keeps the persona that was active when it was written (its saved `personaId`).
 */
export function recordLine(e: MemoryEntry, detail: boolean, userName: string | null = null): RecordLine {
  const kind: RecordLineKind = e.kind === 'chat' && e.mention ? 'mention' : e.kind;
  const who = e.kind === 'mic' ? (userName ?? STREAMER_NAME)
    : e.kind === 'reply' ? (e.personaId ?? '')
      : e.kind === 'event' ? str(e.data?.user)
        : e.viewer?.displayName ?? str(e.data?.displayName);
  const shown = !e.hidden || detail;
  return {
    id: e.id, session: e.sessionIndex, sessionStartedAt: e.sessionStartedAt, ts: e.ts, kind, who: shown ? who : '', platform: e.platform,
    viewer: e.viewer?.id ?? null, test: e.test, hidden: e.hidden, text: shown ? e.text : '',
    // A mic line says whether it was sent to the companion: a `heard` row was saved only ("heard, not sent").
    ...(e.kind === 'mic' ? { sent: e.data?.fate !== 'heard' } : {}),
  };
}
