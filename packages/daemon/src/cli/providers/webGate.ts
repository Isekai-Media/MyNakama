/**
 * THE WEB GATE. One question, answered in code for every
 * send: may this turn's process hold its CLI's own web lookup? Yes only when all three hold, and no on anything else:
 *  - the send is the Brain's (`conversation`), never a helper seat's (chat, data);
 *  - the turn began on the streamer's mic (`streamer-voice`, written by the daemon per code path, never by a prompt);
 *  - every fence in the FINAL text the process reads (history included) is one of Nakama's own: the body's four,
 *    whose words come from the companion package and Nakama. Any other fence (chat, viewer memory, a helper's
 *    report, the inbox, the notebook, the scene, the wake context, a tag nobody named yet) closes it.
 * Outside text is escaped before it is fenced (`<` becomes `&lt;`), so a `<tag>` is never a viewer's spelling.
 * Only a CLI whose web lookup is chosen per process honours a yes (Grok); the others keep the web off on every turn.
 */
const WEB_ROLE = 'conversation';
export const WEB_ORIGIN = 'streamer-voice';
/** The body's four fences (avatar/body.ts; the test pins the two lists equal). */
export const NAKAMA_OWN_FENCES: ReadonlySet<string> = new Set(['body_moves', 'body_state', 'skill_book', 'companion_sheet']);

/** What the gate reads: who sends, where the turn began, and the whole text the process will be given. */
interface WebTurnFacts {
  role?: string;
  origin?: string;
  text: string;
}

/** Anywhere, not only on a line of its own: a replayed turn opens `User: <tag>`. Outside text is escaped, so a stray
 *  `<word>` is the model's own earlier words, and refusing on it fails closed. */
const OPENING_FENCE = /<([a-z_][a-z0-9_]*)>/g;

/** Every opening fence tag, in order. */
export function fenceTags(text: string): string[] {
  return [...text.matchAll(OPENING_FENCE)].map(match => match[1]!);
}

/** Why this send may not use the web; undefined only when it may. */
export function webLookupRefusal(facts: WebTurnFacts): string | undefined {
  if (facts.role !== WEB_ROLE) return `web lookup is the Brain's alone; this send is ${facts.role ?? 'no seat'}'s.`;
  if (facts.origin !== WEB_ORIGIN) return `web lookup needs a turn the streamer spoke; this one began as ${facts.origin ?? 'nothing named'}.`;
  const foreign = fenceTags(facts.text).find(tag => !NAKAMA_OWN_FENCES.has(tag));
  return foreign ? `web lookup is closed: the turn carries ${foreign}.` : undefined;
}
