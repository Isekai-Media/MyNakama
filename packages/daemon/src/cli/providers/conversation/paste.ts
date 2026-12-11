/**
 * What every conversation session shares about typing into its CLI: the environment it is launched in and the
 * paste one line goes in as. The shape is the conversation prototype's (`lib/codex-native.mjs`: `validateText`,
 * `encodePaste`; its Claude adapter uses the same two). Moved here from the Codex adapter when Claude got a session;
 * since 2026-11-18 a turn is cleaned, never refused for what it carries (`cleanConversationText`).
 */
import { buildPersonaEnv } from '../../personaEnv.js';

/** The user's normal CLI login, in place: never a copied home, never a key; only the allowlisted variables. */
export function conversationEnv(parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...buildPersonaEnv(parent, {}), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
}

/**
 * The most one input message to the terminal worker may carry: `terminalWorker.ts` (the prototype's worker, hash-matched,
 * so not imported from here) drops the whole session on a longer one. This is the only length a turn is held to.
 * The prototype's 12,000 was its input box's cap for typed text, not a terminal limit: a spoken turn that carries the
 * self brief, the body's lists and both long rules runs past it, and every such turn was refused.
 */
export const TERMINAL_INPUT_MAX_CHARS = 512_000;

/** ESC, then CSI's parameters, intermediates and final byte (cursor moves, colours, mode switches). */
const ESC_CSI = /\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g;
/**
 * An OSC, DCS, SOS, PM or APC string (titles, hyperlinks, clipboard), introduced by ESC or by its single C1 byte,
 * up to whichever terminator comes first: BEL, ESC `\` or the C1 ST. Both introducers are matched in one pass,
 * before any lone escape is swept, so a string begun one way and ended the other is still taken out whole.
 */
const CONTROL_STRING = /(?:\x1b[\]PX^_]|[\x90\x98\x9d\x9e\x9f])[\s\S]*?(?:\x07|\x1b\\|\x9c)/g;
/** ESC, then any other sequence: intermediates and one final byte (a reset, a charset, a lone ESC's next byte). */
const ESC_OTHER = /\x1b[\x20-\x2f]*[\x30-\x7e]/g;
/** The single-byte C1 CSI and its parameters, intermediates and final byte. */
const C1_CSI = /\x9b[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g;
/** A carriage return, alone or before a line feed: one line break. */
const CARRIAGE_RETURN = /\r\n?/g;
/** A tab: the composer would read it as a key (completion, focus), so it is a space. */
const TAB = /\t/g;
/** Every C0 control but the line feed, DEL, and every C1 control left once the sequences are out. */
const CONTROL = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/g;
/** Half an emoji: a high surrogate with no low after it, or a low with no high before it. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/**
 * A first character either composer acts on before the model sees anything. Claude: `!` shell mode (runs a command
 * under the full lock, no flag turns it off: proven live on Claude Code 2.1.300), `/` a command,
 * `#` a note to memory, `&` a background job, `@` a file. Codex: `/` a command, `!` a shell command, `@` a file,
 * `$` a skill. Leading whitespace does not disarm it.
 */
const LEADING_MARK = /^\s*[!/#&@$]/;
/** The quote a line that begins with a mark is wrapped in: its first character is then plain text to both CLIs. */
const QUOTE = '"';

/**
 * The one cleaner for what a conversation turn types, shared by the Claude and Codex sessions: what a transcript or
 * a prompt can carry is cleaned, and the turn is never refused for it. Terminal control sequences are taken out
 * whole (so no ESC, C0 or C1 control reaches the pty), a carriage return is a line break, a tab a space, half an
 * emoji is dropped, and a line that begins with a mark the composer acts on is quoted, so speech can never run a
 * slash command or a shell escape. Cleaning twice is cleaning once. The session opens its turn on this text, so the
 * receipt it waits for is the line as typed.
 */
export function cleanConversationText(text: string): string {
  const cleaned = text
    .replace(CONTROL_STRING, '').replace(ESC_CSI, '').replace(ESC_OTHER, '').replace(C1_CSI, '')
    .replace(CARRIAGE_RETURN, '\n').replace(TAB, ' ').replace(CONTROL, '').replace(LONE_SURROGATE, '');
  return LEADING_MARK.test(cleaned) ? `${QUOTE}${cleaned.trimStart()}${QUOTE}` : cleaned;
}

/** One line for the composer, as a bracketed paste of the cleaned text. A non-ASCII character goes in as Win32 key
 *  events, because a plain UTF-8 ConPTY write lost punctuation on Codex. Refused only when nothing is left to send,
 *  or when the paste is more than the terminal worker carries in one message. */
export function conversationPaste(raw: string, platform: NodeJS.Platform = process.platform): string {
  const text = cleanConversationText(raw);
  if (!text.trim()) throw new Error('Conversation text is empty once cleaned: nothing to send.');
  let encoded = '\x1b[200~';
  for (const point of text) {
    if (platform !== 'win32' || point.codePointAt(0)! < 128) encoded += point;
    else {
      for (let i = 0; i < point.length; i++) encoded += `\x1b[0;0;${point.charCodeAt(i)};1;0;1_`;
      encoded += '\x1b[0;0;0;0;0;1_';
    }
  }
  encoded += '\x1b[201~';
  if (encoded.length > TERMINAL_INPUT_MAX_CHARS) {
    throw new Error(`Conversation text is too long for the terminal: ${encoded.length} of ${TERMINAL_INPUT_MAX_CHARS} characters once typed.`);
  }
  return encoded;
}
