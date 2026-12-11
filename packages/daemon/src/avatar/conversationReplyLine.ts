/**
 * THE REPLY LINE: a spoken reply, whole, for a page that shows replies as text (the desktop presenter's
 * reply panel). The voice keeps its own exit (`conversation.ts` `spokenExit`: control lines off, cleaned for speech,
 * phrase by phrase, capped); this is the other exit, for the eyes: the same control lines off, the brain's own line
 * breaks and Markdown kept, nothing cleaned for speech. The text is data the page reads as Markdown, never HTML.
 *
 * The control lines are named here once, for both exits.
 */
import { ASKED_WORD } from '@nakama/contracts/brain';
import { SKILL_WORD } from '@nakama/contracts/skillBook';
import { fitReplyLine } from '@nakama/contracts/avatar';
import { isMemoryAskShaped } from '../memory/brainQuery.js';

/** A bare ASKED ending a reply after its words ("Want to go? ASKED"): never spoken, never shown, never counted as asked (W7). */
export const TRAILING_ASKED = new RegExp(`[ \\t*_]*\\b${ASKED_WORD}[ \\t*_.!]*$`);
/** The Brain's ASKED line, alone on its line. */
export const ASKED_LINE = new RegExp(`^[ \\t*_]*${ASKED_WORD}[ \\t*_.!]*$`, 'gm');
/** A SKILL line on its own line: the word, then a row name as the skill book spells one. */
export const SKILL_LINE_ALONE = new RegExp(`^[ \\t]*\`?${SKILL_WORD} [a-z][a-z0-9_]*\\b.*$`, 'gm');
/** A SKILL line folded onto the words before it ("…sure? ASKED SKILL row words"): the act line is last, so to the end. */
export const SKILL_LINE_FOLDED = new RegExp(`(^|\\s)\`?${SKILL_WORD} [a-z][a-z0-9_]*\\b[\\s\\S]*$`);

/** One reply as the page shows it: the whole text, and the captions of the `say`s that speak it, in order. */
export interface ReplyLine {
  text: string;
  spoken: string[];
}

/**
 * The reply for the eyes. `text` is the reply with its line breaks kept (the move or act line already taken off by
 * the caller, which holds the body). A memory request line, a SKILL line and the ASKED word are taken off, as the voice's
 * exit takes them; blank runs fold to one; the length is the contract's cap. '' when nothing is left to show.
 */
export function displayExit(text: string): string {
  const kept = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').filter((line) => !isMemoryAskShaped(line)).join('\n');
  let t = kept.replace(SKILL_LINE_ALONE, '').replace(SKILL_LINE_FOLDED, '$1').replace(ASKED_LINE, '').trimEnd();
  for (let was = ''; was !== t;) { was = t; t = t.replace(TRAILING_ASKED, '').trimEnd(); }
  return fitReplyLine(t.replace(/\n[ \t]*(?:\n[ \t]*)+/g, '\n\n'));
}
