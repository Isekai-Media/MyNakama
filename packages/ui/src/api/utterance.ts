/**
 * The spoken-utterance contract as a page reads it off `/ws` (the Chat page's spoken section, the subtitles):
 * one event per phrase heard, keyed by `(replyId, phraseIndex)`.
 */
import { SPOKEN_PHRASE_MAX_CHARS, SPOKEN_SOURCES, SPOKEN_UTTERANCE_TOPIC, type SpokenUtterance } from '@nakama/contracts/voice';

export {
  SPOKEN_ESTIMATE_MAX_MS, SPOKEN_ESTIMATE_MIN_MS, SPOKEN_ESTIMATE_MS_PER_CHAR, SPOKEN_HISTORY_MAX,
  SPOKEN_PHRASE_MAX_CHARS, SPOKEN_SOURCES, SPOKEN_UTTERANCE_FIELDS, SPOKEN_UTTERANCE_TOPIC, SPOKEN_UTTERANCES_ROUTE,
  spokenEndsAt, type SpokenSource, type SpokenUtterance,
} from '@nakama/contracts/voice';

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** A consumer reads the stream as data: anything that is not exactly one well-formed phrase is refused. */
export function isSpokenUtterance(value: unknown): value is SpokenUtterance {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return e.type === SPOKEN_UTTERANCE_TOPIC
    && nonEmpty(e.personaId) && nonEmpty(e.replyId)
    && nonEmpty(e.text) && (e.text as string).length <= SPOKEN_PHRASE_MAX_CHARS
    && Number.isInteger(e.phraseIndex) && (e.phraseIndex as number) >= 0
    && Number.isFinite(e.startedAt)
    && (e.endedAt === undefined || (Number.isFinite(e.endedAt) && (e.endedAt as number) >= (e.startedAt as number)))
    && (SPOKEN_SOURCES as readonly unknown[]).includes(e.source);
}
