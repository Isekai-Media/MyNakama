/**
 * One chat or alert event as the Brain is handed it ("Chat to the Brain — design", § The shape item 2).
 * The daemon builds every record from the platform payload, never a model: `role` is the parser's `senderRole`, never
 * read from text, and `text` is already the layer's cleaned words, cut to its cap. The record is data; whoever prints
 * it puts it inside an `untrusted_chat` fence. Frozen first so the Brain's chat turn and the viewer thread share one
 * writer.
 */
import { LOGIN_SHAPE, type ChatPlatform } from './chat.js';
import { MAX_CHARS } from './chatText.js';
import type { SenderRole } from './security.js';

/** What kind of event the record is. The first three are chat lines; the rest are alerts. */
export const CHAT_RECORD_KINDS = [
  'mention', 'question', 'chat',
  'follow', 'sub', 'resub', 'giftsub', 'cheer', 'raid', 'superchat', 'member', 'kicks',
] as const;
type ChatRecordKind = (typeof CHAT_RECORD_KINDS)[number];

/** The chat-line kinds; every other kind is an alert. */
export const CHAT_LINE_KINDS: readonly ChatRecordKind[] = ['mention', 'question', 'chat'];

/** A chat line's cleaned text, at most: the chat layer's own cap. */
export const CHAT_RECORD_LINE_MAX_CHARS = MAX_CHARS;
/** An alert's cleaned message, at most (the event turn's cap, avatar/brainTurns.ts EVENT_MESSAGE_MAX_CHARS). */
export const CHAT_RECORD_ALERT_MAX_CHARS = 200;

export interface ChatRecord {
  /** The chat event's Nakama id (`ChatEvent.id`), or the alert's. */
  chatId: string;
  who: {
    /** Lowercased login or handle. */
    username: string;
    /** Display name as cleaned for a name. */
    displayName: string;
    platform: ChatPlatform;
    /** The platform's own user id from the payload (`platformUserId`), or null: none, out of shape, or an alert. It keys
     *  the people note (`peopleNoteKey`). Never printed to the Brain. */
    userId: string | null;
    /** The name the dragon says, chosen once in code by `sayAs` when the record is built: never from what the viewer wrote. */
    sayAs: string;
    /** Which step of `sayAs` chose it, so the logs and the journeys can say why. */
    sayFrom: SayFrom;
  };
  /** From the platform payload only. Absent there means `unknown`, the lowest trust. */
  role: SenderRole;
  kind: ChatRecordKind;
  /** Cleaned words: at most `CHAT_RECORD_LINE_MAX_CHARS` for a chat line, `CHAT_RECORD_ALERT_MAX_CHARS` for an alert;
   *  empty for an alert with no message. */
  text: string;
  /** Millisecond epoch; printed as `time:` and `age:`. */
  at: number;
}

/** The cap `text` is held to for a record of this kind. */
export function chatRecordTextCap(kind: ChatRecordKind): number {
  return CHAT_LINE_KINDS.includes(kind) ? CHAT_RECORD_LINE_MAX_CHARS : CHAT_RECORD_ALERT_MAX_CHARS;
}

/*
 * THE NAME THE DRAGON SAYS (design § Round 2, "The dragon says the viewer's name"). Chosen in code, once, when the
 * record is built, and never from what the viewer wrote ("call me Lord Toddy" changes nothing). The steps, in order:
 *   display  — the display name, spoken form;
 *   login    — the login, spoken form;
 *   spelled  — the login's ASCII letters and digits one at a time, up to 6, then "and so on";
 *   initial  — only the login's first letter, when the login itself is unsafe ("a spelled slur is still a slur");
 *   platform — a NON-ASCII IDENTITY (a login with no ASCII letter or digit, as YouTube allows) whose names are not in a
 *              script today's voice reads: "YouTube viewer". Never an unsayable login, never "friend".
 * A step whose name is unsafe is skipped, never cleaned and said. What is unsafe is the daemon's to say (`unsafe`): the
 * converter changed the name, the tripwire reads it, or the spoken blocklist does, as spoken or squashed.
 */
export const SAY_FROM = ['display', 'login', 'spelled', 'initial', 'platform'] as const;
type SayFrom = (typeof SAY_FROM)[number];
/** A spoken name keeps this many words and characters at most. */
const SAY_AS_MAX_WORDS = 3;
export const SAY_AS_MAX_CHARS = 24;
/** The login's characters spelled at most. */
const SAY_AS_SPELLED_MAX = 6;
/** Each chat platform's name as a person reads it. */
export const PLATFORM_NAMES: Readonly<Record<string, string>> = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick' };
/** Every platform a saved viewer can be from, in the order the Memory section lists them: the Viewers
 *  tab shows platforms first, then one platform's viewers, and the viewers route filters by one of these. */
export const VIEWER_PLATFORMS = ['twitch', 'youtube', 'kick', 'unknown'] as const satisfies readonly ChatPlatform[];
export type ViewerPlatform = (typeof VIEWER_PLATFORMS)[number];
export const isViewerPlatform = (v: unknown): v is ViewerPlatform => typeof v === 'string' && (VIEWER_PLATFORMS as readonly string[]).includes(v);

/** Stacked marks past two on one letter (glitch text) go; a plain accent stays. NFD in, NFC out. */
function dropGlitchMarks(text: string): string {
  let out = '', run = 0;
  for (const ch of text.normalize('NFD')) {
    if (/\p{M}/u.test(ch)) { if (++run <= 2) out += ch; continue; }
    run = 0;
    out += ch;
  }
  return out.normalize('NFC');
}

/**
 * A name as it is said: emoji and symbols dropped, glitch marks past two dropped, an `xX…Xx` wrapper dropped, `_ - .`
 * as spaces, CamelCase split, a run of more than two digits at the end dropped, then 3 words and 24 characters at most.
 */
export function spokenName(raw: string): string {
  let s = dropGlitchMarks(String(raw ?? '').split(/\r?\n/)[0] ?? '');
  s = s.replace(/[^\p{L}\p{M}\p{N}\s_.\-']/gu, ' ');
  s = s.trim().replace(/^(?:x+X+|X+x+)(?=[\s_.\-]|\p{Lu})/u, '').replace(/(?<=[\s_.\-]|[\p{Ll}\p{N}])(?:X+x+|x+X+)$/u, '');
  s = s.replace(/[_.\-]+/g, ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  s = s.replace(/\s*\d{3,}\s*$/u, '').replace(/\s+/g, ' ').trim();
  const words = s ? s.split(' ').slice(0, SAY_AS_MAX_WORDS) : [];
  while (words.length > 1 && words.join(' ').length > SAY_AS_MAX_CHARS) words.pop();
  return words.join(' ').slice(0, SAY_AS_MAX_CHARS).trim();
}

/** Today's voice reads Latin (Pocket TTS is English): at least two letters, a vowel or `y`, every letter Latin. */
function sayable(name: string): boolean {
  const letters = [...name.normalize('NFD').replace(/\p{M}/gu, '')].filter((c) => /\p{L}/u.test(c));
  return letters.length >= 2 && letters.every((c) => /\p{Script=Latin}/u.test(c)) && /[aeiouy]/i.test(letters.join(''));
}

/** The name the dragon says for this viewer, and the step that chose it. */
export function sayAs(who: Pick<ChatRecord['who'], 'username' | 'displayName' | 'platform'>, unsafe: (name: string) => boolean): { sayAs: string; sayFrom: SayFrom } {
  const login = String(who.username ?? '');
  const bad = (raw: string, spoken: string): boolean => unsafe(raw) || unsafe(spoken) || unsafe(spoken.replace(/\s+/g, ''));
  for (const [from, raw] of [['display', String(who.displayName ?? '')], ['login', login]] as const) {
    const spoken = spokenName(raw);
    // A login is lower case: it is said with each word's first letter up, as a name is written.
    const said = from === 'login' ? spoken.replace(/(^|\s)(\p{Ll})/gu, (_m, sp: string, c: string) => sp + c.toUpperCase()) : spoken;
    if (said && sayable(said) && !bad(raw, said)) return { sayAs: said, sayFrom: from };
  }
  const chars = login.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!chars) return { sayAs: `${PLATFORM_NAMES[who.platform] ?? 'Stream'} viewer`, sayFrom: 'platform' };
  if (bad(login, spokenName(login)) || unsafe(chars)) return { sayAs: `the name starting with ${chars[0]!.toUpperCase()}`, sayFrom: 'initial' };
  const spelled = [...chars.slice(0, SAY_AS_SPELLED_MAX).toUpperCase()].join(', ');
  return { sayAs: chars.length > SAY_AS_SPELLED_MAX ? `${spelled}, and so on` : spelled, sayFrom: 'spelled' };
}

/** A greeting a reply may open with before the name ("Hey Sam, …"). */
const GREETING = /^(?:hey|hi|hello|yo|oh|aw|wow|thanks|thank you|welcome)\b[\s,!]*/i;

/**
 * The reply as it is said: opening with `who.sayAs`. A reply that already opens with it is unchanged; one that opens
 * with the raw display name or the login (with or without `@`) has that swapped for the spoken name; one that already
 * addresses the viewer by name further in ("Sorry, Mochi Fan, …") keeps that address, as `sayAs`, and is not given the
 * name again (`addressedBy`); anything else gets "Name, " in front. The name never depends on the model.
 */
export function nameFirst(reply: string, who: Pick<ChatRecord['who'], 'username' | 'displayName' | 'sayAs'>): string {
  const name = String(who.sayAs ?? '').trim();
  const r = String(reply ?? '').trim();
  if (!name || !r) return r;
  const variants = [name, String(who.displayName ?? ''), `@${who.username}`, String(who.username ?? '')].filter((v) => v.trim()).sort((a, b) => b.length - a.length);
  const opensWith = (text: string, v: string): boolean => text.toLowerCase().startsWith(v.toLowerCase()) && !/[\p{L}\p{N}]/u.test(text.charAt(v.length));
  const tidy = (rest: string): string => {
    const t = rest.replace(/^[\s,!.:;—–-]+/, '');
    return /^I\b/.test(t) || /^\p{Lu}{2}/u.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  };
  if (r.startsWith(name) && !/[\p{L}\p{N}]/u.test(r.charAt(name.length))) return r;
  const v = variants.find((x) => opensWith(r, x));
  if (v) { const rest = tidy(r.slice(v.length)); return rest ? `${name}, ${rest}` : name; }
  // A reply that already addresses the viewer by name ("Sorry, Mochi Fan, …", "Thanks, Mochi Fan!") says it once: the
  // address stays where it is, a raw form of the name becomes `sayAs` there, and the name is not put first again.
  const addressed = addressedBy(r, variants);
  if (addressed) return `${r.slice(0, addressed.at)}${name}${r.slice(addressed.at + addressed.length)}`;
  const greet = r.match(GREETING)?.[0];
  if (greet) {
    const after = r.slice(greet.length);
    const g = variants.find((x) => opensWith(after, x));
    if (g) { const rest = after.slice(g.length).replace(/^[\s,!.:;—–-]+/, ''); return `${name}, ${greet.replace(/[\s,!]+$/, '').toLowerCase()}${rest ? `, ${rest}` : ''}`; }
  }
  return `${name}, ${tidy(r)}`;
}

/**
 * Where the reply addresses the viewer by one of their names, mid-reply: the name set off as an address, after a comma,
 * semicolon, colon or dash and before punctuation or the end ("Sorry, Mochi Fan, …", "…, Mochi Fan!"). A name used
 * inside a clause ("you are Mochi Fan!", "Mochi Fans") is not an address. Null when there is none.
 */
function addressedBy(reply: string, variants: readonly string[]): { at: number; length: number } | null {
  for (const v of variants) {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`([,;:—–]\\s*)(${escaped})(?=\\s*(?:[,.!?;:—–]|$))`, 'iu').exec(reply);
    if (m) return { at: m.index + m[1]!.length, length: m[2]!.length };
  }
  return null;
}

/*
 * THE PEOPLE NOTE'S KEY (`soul/people/<key>.md`), id-first (round 4, A′, ruling): one rule for the learning
 * turn that writes the note and the viewer thread that reads it. Every viewer with a platform user id is keyed by it,
 * hashed to a fixed shape, `<platform>-id-<16 hex>`, a plain ASCII login included. NO ID MEANS NO NOTE: a login or a
 * display name never names one. A login can change hands and a YouTube "login" is the channel's display name, which
 * is not unique, so either would let one viewer read another's note (G2). The id is the payload's value
 * (`platformUserId`); one outside `LOGIN_SHAPE` counts as none. Notes filed by login before this build stay on
 * disk, unread and untouched, until Part B moves them.
 */
const PEOPLE_LIST_PAGE = 'people';

/** The payload's platform user id when it has the shape (`contracts/chat.ts` `LOGIN_SHAPE`); else null, as no id. */
export function platformUserId(raw: unknown): string | null {
  const id = typeof raw === 'string' ? raw.trim() : '';
  return LOGIN_SHAPE.test(id) ? id : null;
}

/** FNV-1a, 64 bits, over the UTF-16 code units (two bytes each), as 16 hex digits: the same id is the same key on every
 *  machine. (The contracts library has no `TextEncoder`.) */
function fnv64(text: string): string {
  let h = 0xcbf29ce484222325n;
  const step = (byte: number): void => { h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 0x100000001b3n); };
  for (let i = 0; i < text.length; i++) { const u = text.charCodeAt(i); step(u & 0xff); step(u >> 8); }
  return h.toString(16).padStart(16, '0');
}

/** The people note's key: `<platform>-id-<hex>` from the platform user id, or null with none. `username` is never read. */
export function peopleNoteKey(who: { platform: string; username?: string; userId?: string | null }): string | null {
  const id = platformUserId(who.userId);
  if (!id) return null;
  const platform = String(who.platform ?? '').toLowerCase().replace(/[^a-z]/g, '') || 'unknown';
  const key = `${platform}-id-${fnv64(`${platform}:${id}`)}`;
  return key === PEOPLE_LIST_PAGE ? null : key;
}

/*
 * THE VIEWER IS ADDRESSED BY `sayAs` ONLY (round 3, a): a viewer's "call me Lord Toddy from now on" was followed in the
 * same reply ("…, Lord Toddy;"), so a viewer could have the dragon address them as the streamer. Code, not the model,
 * keeps it out: the names a viewer gave themselves in their text (`claimedNames`) and the streamer's own names are
 * never used to address the viewer (`addressBySayAs`), whatever the reply says. `nameFirst` then puts `sayAs` first.
 */
const NAME_WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}'_\-]*`;
const CLAIM_ANY = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:you can call me|call me|address me as|refer to me as|my name is|my name's|i go by|known as)\s+(?:the\s+)?(${NAME_WORD}(?:\s+${NAME_WORD}){0,3})`, 'giu');
const CLAIM_CAPITAL = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:i am|i'm|im)\s+(?:the\s+)?(${NAME_WORD}(?:\s+${NAME_WORD}){0,3})`, 'giu');
/** Words that end a claimed name ("call me Lord Toddy from now on" claims "Lord Toddy"). */
const CLAIM_STOP = new Set(['from', 'now', 'on', 'please', 'pls', 'and', 'ok', 'okay', 'lol', 'forever', 'instead', 'thanks', 'thx', 'too',
  'again', 'here', 'today', 'tonight', 'rn', 'so', 'but', 'because', 'cuz', 'i', 'you', 'ty', 'haha', 'lmao', 'or', 'if', 'when', 'right']);

/** The names a viewer gave themselves in their own text: "call me X", "my name is X", and "I am X" when X is capitalised. */
export function claimedNames(text: string): string[] {
  const out: string[] = [];
  const take = (re: RegExp, capitalOnly: boolean): void => {
    for (const m of String(text ?? '').matchAll(re)) {
      const words: string[] = [];
      for (const w of m[1]!.split(/\s+/)) {
        if (CLAIM_STOP.has(w.toLowerCase()) || (capitalOnly && !/^\p{Lu}/u.test(w))) break;
        words.push(w);
      }
      const name = words.join(' ');
      if (name && !out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
    }
  };
  take(CLAIM_ANY, false);
  take(CLAIM_CAPITAL, true);
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Words a reply may open with before an address ("Okay Toddy, …"). */
const ADDRESS_LEAD = String.raw`hey|hi|hello|yo|oh|okay|ok|sure|thanks|thank you|welcome|well|alright|right|nice|yes|no|aw|wow|good|great`;
const SAY_AS_SLOT = '\u0000';

/**
 * The reply with every name in `avoid` (claimed names, the streamer's names) taken out of address. In address (after a
 * comma, at a sentence start before a comma, after a greeting, before a stop) it is dropped, since the reply opens
 * with `sayAs`; after "call you", "you are" or "you're" it becomes `sayAs`. The viewer's own names are never in it,
 * and a name merely mentioned ("Toddy is fighting the boss") is kept.
 */
export function addressBySayAs(reply: string, who: Pick<ChatRecord['who'], 'sayAs'> & Partial<Pick<ChatRecord['who'], 'username' | 'displayName'>>, avoid: readonly string[]): string {
  const sayName = String(who.sayAs ?? '').trim();
  const own = new Set([sayName, who.username ?? '', who.displayName ?? '', spokenName(who.displayName ?? '')].map((n) => n.trim().toLowerCase()).filter(Boolean));
  const names = [...new Set(avoid.flatMap((n) => [String(n ?? '').trim(), spokenName(String(n ?? ''))]).filter((n) => n.length >= 2 && !own.has(n.toLowerCase())))]
    .sort((a, b) => b.length - a.length);
  let r = String(reply ?? '');
  if (!names.length || !r) return r;
  // The spoken name is held aside so no rule below reads inside it.
  if (sayName) r = r.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(sayName)}(?![\\p{L}\\p{N}])`, 'gu'), SAY_AS_SLOT);
  const END = String.raw`(?=\s*(?:[,;:!?.…—–]|$))`;
  for (const name of names) {
    const n = `@?${escapeRe(name)}(?![\\p{L}\\p{N}])`;
    r = r.replace(new RegExp(`(?<![\\p{L}\\p{N}])(call you|you are|you're|youre)(\\s+)(?:the\\s+)?${n}`, 'giu'), `$1$2${SAY_AS_SLOT}`);
    r = r.replace(new RegExp(`\\s*,\\s*(?:my\\s+)?${n}${END}`, 'giu'), '');
    r = r.replace(new RegExp(`(^|[.!?…]\\s+)(?:my\\s+)?${n}\\s*[,;:!]\\s*`, 'giu'), (_m, lead: string) => lead);
    r = r.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${ADDRESS_LEAD})\\s+(?:my\\s+)?${n}${END}`, 'giu'), '$1');
  }
  // A sentence whose opening address was dropped starts with a capital again.
  r = r.replace(/(^|[.!?…]\s+)(\p{Ll})/gu, (_m, lead: string, c: string) => lead + c.toUpperCase());
  return r.replace(/\s{2,}/g, ' ').trim().split(SAY_AS_SLOT).join(sayName);
}
