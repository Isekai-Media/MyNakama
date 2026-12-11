/**
 * The door's word checks (§ D3.3, § D3.4, § D3.5, § D3.9), read from the streamer's TRANSCRIPT, never from the
 * brain's reply or the stream-context fence. Pure functions; the door calls them in the order `voice.ts` lists.
 */

const fold = (s: string): string => s.toLowerCase().replace(/[‘’]/g, "'");

/** The keep-cue (security, threat 4: `keep` and `add` narrowed). */
const CUE = /\b(remember|note|write down|don'?t forget|notebook|remind)\b/;
const KEEP = /\bkeep\b(?:\s+\S+){0,3}?\s+(?:that|this|it|in mind)\b/;
/** `add … to`, and `adding … to` as a request ("try adding that update to the notes", from a live walk); never
 *  "I keep adding salt to the soup": `adding` counts only at a clause start or after a request word. */
const ADD = /\badd\b(?:\s+\S+){0,3}?\s+to\b|(?:^|[,.;:!?]\s*|\b(?:try|start|go ahead and|please|can you|could you)\s+)adding\b(?:\s+\S+){0,3}?\s+to\b/;

/*
 * The forms added for a live test's finding 6 are keep REQUESTS only, and a negated one is no cue
 * (review fix): "jot this … down", "write this game idea down", "can you save that".
 * "I can save this run" and "do not jot this down" keep nothing.
 */
const JOT = /\bjot\b/g;
const WRITE_DOWN = /\bwrite\b(?:\s+\S+){0,4}?\s+down\b/g;
/** `save this/that/it` at a clause start, after a request word, or said with where it goes. */
const SAVE_REQUEST = /(?:^|[,.;:!?]\s*|\b(?:ok|okay|so|hey|please|can you|could you|would you|will you|go ahead and|are you able to)\s+)save\s+(?:that|this|it)\b/g;
const SAVE_WHERE = /\bsave\s+(?:that|this|it)\b(?:\s+\S+){0,4}?\s+(?:to|in|into)\s+(?:the|my|a|your)\s+(?:\S+\s+){0,3}?(?:notebook|notes?|folder)\b/g;
/** A negative right before the cue: "do not jot", "don't you write it down", "no need to write …", "never save". */
const NEGATED = /\b(?:don'?t|do not|never|no need to|not to)(?:\s+\S+){0,2}?\s*$/;

/** One match of `re` in `t` that is not negated. */
function requested(t: string, re: RegExp): boolean {
  for (const m of t.matchAll(re)) {
    const at = m.index + m[0].search(/\b(?:jot|write|save)\b/);
    if (!NEGATED.test(t.slice(0, at))) return true;
  }
  return false;
}

export function hasKeepCue(transcript: string, entry: 'remember' | 'add_to_note'): boolean {
  const t = fold(transcript);
  return CUE.test(t) || KEEP.test(t) || (entry === 'add_to_note' && ADD.test(t))
    || requested(t, JOT) || requested(t, WRITE_DOWN) || requested(t, SAVE_REQUEST) || requested(t, SAVE_WHERE);
}

/** A keep word the streamer said with a negative right before it ("do not jot this down", "don't note that"). */
const KEEP_WORD = /\b(?:jot|write|save|note|remember|keep|add)\b/g;
/** "don't forget to note it" is a keep request: a negative before "forget" is no refusal. */
const DONT_FORGET = /\b(?:don'?t|do not|never) forget\b(?:\s+\S+){0,2}?\s*$/;

/**
 * The streamer said NOT to keep it: with the keep-cue retired as a requirement, this
 * is the one word check that still refuses a write. Any keep word with a negative right before it.
 */
export function refusesKeep(transcript: string): boolean {
  const t = fold(transcript);
  for (const m of t.matchAll(KEEP_WORD)) {
    const before = t.slice(0, m.index);
    if (NEGATED.test(before) && !DONT_FORGET.test(before)) return true;
  }
  return false;
}

/** Words that carry no content of their own. */
const STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'are', 'was', 'his', 'her', 'its', 'our',
  'they', 'them', 'has', 'have', 'had', 'but', 'not', 'out', 'off', 'from', 'into', 'about', 'just', 'also', 'then']);
/** The floor (security, threat 1 and 13): fewer content words than this need the exact words. */
const CONTENT_WORDS_MIN = 3;
const OVERLAP_MIN = 0.6;

const words = (s: string): string[] => fold(s).match(/[a-z0-9']+/g) ?? [];
const contentWords = (s: string): string[] => words(s).filter((w) => w.length >= 3 && !STOP.has(w));

/** The text is the streamer's own: 3+ content words, 60% of them in his words, or else his exact words. */
export function isStreamersWords(text: string, transcript: string): boolean {
  const said = new Set(words(transcript));
  const content = contentWords(text);
  if (content.length >= CONTENT_WORDS_MIN) {
    const present = content.filter((w) => said.has(w)).length;
    if (present / content.length >= OVERLAP_MIN) return true;
  }
  const t = fold(text).replace(/\s+/g, ' ').trim();
  return t.length > 0 && fold(transcript).replace(/\s+/g, ' ').includes(t);
}

/** A time word in the streamer's words (D3.5). A bare digit is not one ("remember my 3 cats"; review finding 2). */
const HOUR_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const TIME_WORD = /\b(am|pm|o'clock|noon|midnight|tonight|tomorrow|morning|evening)\b/;

/**
 * The streamer's words carry the time the model gave: a time word, or the model's hour as he would say it, in 24-hour
 * or 12-hour form (`18:00` is heard as `18` or `6`).
 */
export function hasTimeCue(transcript: string, at: string): boolean {
  const t = fold(transcript);
  if (TIME_WORD.test(t)) return true;
  const m = /(\d{1,2}):\d{2}$/.exec(at);
  if (!m) return false;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const forms = new Set([String(h), String(h).padStart(2, '0'), String(h12)]);
  if (words(t).some((w) => forms.has(w))) return true;
  // The hour as it is said, only inside a time phrase ("at six", "six o'clock"): "my six cats" is no time
  // (review fix).
  const w = HOUR_WORDS[h12 - 1]!;
  return new RegExp(`\\b(?:at|by|around|until|till|before|after)\\s+${w}\\b|\\b${w}\\s+(?:o'clock|am|pm|tonight|thirty|fifteen|in the (?:morning|afternoon|evening))\\b`).test(t);
}

/**
 * A yes settles a keep that waited (D3.9). In a long sentence the yes must be in the first 4 words, and a negative word
 * in the first 5 refuses (review finding 1). A SHORT sentence (at most `YES_SHORT_WORDS`) is heard whole, so "Did you
 * create it? I said yes" is a yes (from a live walk); there a negative word, or a word that holds ("wait", "hold
 * on", "later"), anywhere refuses ("no, don't, yes I know but not now", "yes but wait"). `do it` is never a yes.
 */
const YES = /\b(yes|yeah|yep|sure|keep it)\b/;
const YES_ANYWHERE = /\b(yes|yeah|yep)\b/;
/**
 * A yes that is an order to go on ("go ahead and add it", "save it"): it counts away from the front only when it ENDS
 * the sentence, filler aside. "add it for like nine PM" is a change to what was asked, never its yes (in a live
 * session that sentence kept a line in the streamer's notebook).
 */
const YES_ORDER = /\b(?:keep it|go ahead|add it|write it|save it)((?:\s+(?:please|now|then|thanks|thank you|for me|already|in|there|too))*)$/;
/** A hedge is not a yes: "maybe add it", "I might keep it". */
const HEDGES = new Set(['maybe', 'perhaps', 'might', 'probably', 'possibly']);
const NEGATIVE = new Set(['no', 'nope', 'not', "don't", 'dont', 'never', 'cancel', 'stop']);
const HOLDS = new Set(['wait', 'hold', 'later', 'hang', 'moment']);
const YES_SHORT_WORDS = 12;
export function saidYes(transcript: string): boolean {
  const all = words(transcript);
  const refuses = (w: string) => NEGATIVE.has(w) || w.endsWith("n't");
  if (all.length <= YES_SHORT_WORDS) {
    if (all.some((w) => refuses(w) || HOLDS.has(w) || HEDGES.has(w))) return false;
    return YES.test(all.slice(0, 4).join(' ')) || YES_ANYWHERE.test(all.join(' ')) || YES_ORDER.test(all.join(' '));
  }
  if (all.slice(0, 5).some(refuses)) return false;
  return YES.test(all.slice(0, 4).join(' '));
}

const NOT_A_NAME = new Set(['i', "i'm", "i'll", "i've", "i'd", 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'sunday', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']);

/**
 * The note names a person (D3.9; security's floor): a known viewer's name, or a capitalised word that does not start
 * a sentence and is not `I`, a weekday or a month. It leans towards asking: a false yes costs one spoken "yes".
 */
export function namesAPerson(text: string, known: Iterable<string>): boolean {
  const all = new Set(words(text));
  for (const name of known) {
    const n = fold(name).trim();
    if (n && all.has(n)) return true;
  }
  const tokens = text.split(/\s+/);
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]!.replace(/^[^A-Za-z]+|[^A-Za-z']+$/g, '');
    if (!/^[A-Z][a-z']/.test(tok) || NOT_A_NAME.has(tok.toLowerCase())) continue;
    if (/[.!?]$/.test(tokens[i - 1]!)) continue; // the start of a sentence
    return true;
  }
  return false;
}
