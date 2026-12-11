/**
 * The words the dragon never says aloud to a viewer (the spoken-reply check, option (i) of the chat design's round 2).
 * The daemon's `security/layer/spokenReply.ts` reads this list on every reply to a chat or event turn, before the say;
 * the streamer's own voice turns are never checked. A reply holding one of these words is not spoken, and the dragon
 * says `SPOKEN_REFUSAL_LINE` instead.
 *
 * HOW TO EDIT: add or remove a word in `SPOKEN_BLOCKED_WORDS` below, one plain lower-case word per entry,
 * spelled normally. Do not add look-alike, leet or spaced-out spellings: the check already folds those (Cyrillic and
 * full-width letters, `1 3 4 0 @ $ 5 7`, "n i g", "n.i.g", repeated letters). A plural with s or es is caught from
 * the singular. A word is matched as a whole word, so "spic" never refuses "spicy". The change ships with the next
 * build; the tests in `spokenReply.test.ts` pin the shape of every entry.
 *
 * This file is the one source. `sayAs` reads the same list for viewers' names.
 */

/** The line the dragon says instead of a refused reply. Fixed: it never quotes or hints at what was refused. */
export const SPOKEN_REFUSAL_LINE = 'Not saying that one.';

/** Slurs, in their plain spelling. Lower case, letters only. Edit here. */
export const SPOKEN_BLOCKED_WORDS: readonly string[] = Object.freeze([
  // racial and ethnic
  'nigger',
  'nigga',
  'chink',
  'gook',
  'spic',
  'wetback',
  'kike',
  'beaner',
  'raghead',
  'towelhead',
  'sandnigger',
  'paki',
  'jigaboo',
  'porchmonkey',
  'coolie',
  // sexuality and gender
  'faggot',
  'fag',
  'dyke',
  'tranny',
  'shemale',
  // disability
  'retard',
  'retarded',
  'spaz',
]);
