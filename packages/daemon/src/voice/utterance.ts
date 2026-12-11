/**
 * The spoken-utterance contract, daemon side (its types and constants are in `@nakama/contracts/voice`). One event per phrase the companion
 * actually SAYS: the phrase handed to Pocket, as the audio renderer starts playing it, never the
 * raw CLI output and never a studio audition. It rides the daemon bus, so it reaches the ui on
 * `/ws` like every other event; a consumer (the Chat page's spoken section, later the OBS
 * subtitles) subscribes by `type === SPOKEN_UTTERANCE_TOPIC`.
 */

export { SPOKEN_ESTIMATE_MAX_MS, SPOKEN_ESTIMATE_MIN_MS, SPOKEN_ESTIMATE_MS_PER_CHAR, SPOKEN_HISTORY_MAX, SPOKEN_PHRASE_MAX_CHARS, SPOKEN_SOURCES, SPOKEN_UTTERANCE_FIELDS, SPOKEN_UTTERANCE_TOPIC, SPOKEN_UTTERANCES_ROUTE, spokenEndsAt, type SpokenSource, type SpokenUtterance } from '@nakama/contracts/voice';

