/**
 * How a Claude conversation session is launched and typed into. The shape is the conversation prototype's Claude adapter
 * (`lib/claude-native.mjs`: `claudeLaunchArgs`, `claudeBlockingScreen`, `claudeIdleComposer`,
 * `claudeHasDraft`); the lock is Nakama's Claude lock, whole (`../guard.ts`), which leads with the prototype's `--safe-mode`
 * (every Claude role has it since its tool list was emptied; this session had it first).
 * Under that line Claude Code 2.1.322 declares no tool at all in its own record (measured 2026-11-12, a
 * tool-boundary measurement); without `--safe-mode` the same lock declared 23, 20 of them browser tools.
 *
 * Three things differ from the prototype, each measured:
 *  - the notes go by file (`--system-prompt-file`), not as an argument: a persona's notes are long and multi-line;
 *  - an empty composer may show the CLI's own `Try "…"` placeholder (`cli/pty/readiness.ts` already knows it), and its
 *    footer is not asked for a known phrase: an idle composer was seen with "paste again to expand" under it;
 *  - the composer must show the WHOLE paste before Enter (the Codex route's rule), where the prototype asks only
 *    that some draft is shown.
 */
import { stripVTControlCharacters } from 'node:util';
import { conversationPaste } from '../../conversation/paste.js';
import { firstScreenLine } from '../../conversation/session.js';
import { claudeLockdownInstructions, hardenClaudeArgs } from '../guard.js';

/** The two things a persona may choose for its Claude; either may be left to the CLI. */
export interface ClaudeBrain { model?: string; effort?: string }

const SESSION_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** Nakama's own lock for a persona's args: only a model and an effort survive, every safety switch is rebuilt, and
 *  no prompt flag of the persona's is admitted. */
const locked = (personaArgs: readonly string[]): string[] => hardenClaudeArgs(claudeLockdownInstructions(personaArgs, null, true), true).args;

/** The model and effort a persona's own args choose; nothing else in them is read. */
export function claudeBrain(personaArgs: readonly string[]): ClaudeBrain {
  const args = locked(personaArgs), brain: ClaudeBrain = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--model') brain.model = args[++i];
    else if (args[i] === '--effort') brain.effort = args[++i];
  }
  return brain;
}

/** The measured line: every customization off, no tool, no MCP server, no user settings, never asking; a session
 *  id Nakama chose, so its record is one exact file; the session's notes by file, in place of the CLI's own prompt. */
export function claudeConversationArgs(personaArgs: readonly string[], sessionId: string, notesFile: string): string[] {
  if (!SESSION_ID.test(sessionId)) throw new Error('A Claude conversation session id must be a UUID.');
  return [...locked(personaArgs), '--session-id', sessionId, '--system-prompt-file', notesFile];
}

const normalized = (screen: string): string => stripVTControlCharacters(screen).replace(/ /g, ' ').replace(/\r/g, '');

/** The kinds of screen only the user may answer. */
export type ClaudeBlockKind = 'trust' | 'folder' | 'permission' | 'model' | 'usage' | 'login' | 'question';

/** The first line with words after the one that matches `head`: the folder a question names. */
const lineAfter = (text: string, head: RegExp): string | undefined => {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => head.test(line));
  return at < 0 ? undefined : lines.slice(at + 1).map((line) => line.trim()).find(Boolean);
};
/** A choice screen's footer: Claude's own confirm or cancel row. */
const CHOICE_FOOTER = /Enter to confirm|Esc to cancel/i;
/** A choice screen's selected row: the cursor mark, then words. */
const CHOICE_ROW = /^[ \t]*❯[ \t]*\S/m;

/** A screen only the user may answer (the prototype's signatures: the screen's own structure, never words a conversation
 *  could hold). Nakama never answers one. */
export function claudeBlockingScreen(screen: string): { kind: ClaudeBlockKind; message: string } | null {
  const text = normalized(screen);
  if (/^\s*Accessing workspace:/m.test(text) && /Yes, I trust this folder/.test(text)) return { kind: 'trust', message: 'Claude asks whether this folder is trusted.' };
  // Claude 2.1.333, for a folder added with --add-dir outside a trusted one (captured 2026-12-01).
  if (/^\s*Adding a new directory:/m.test(text) && /Yes, add it/.test(text)) {
    const folder = lineAfter(text, /^\s*Adding a new directory:/);
    return { kind: 'folder', message: `Claude is asking whether to trust a folder${folder ? `: ${folder}` : ''}.` };
  }
  if (/^\s*(?:Do you want to proceed\?|Allow .*\?|Claude needs your permission)/m.test(text) && /(?:Yes|Allow once)/.test(text) && /(?:No|Esc to cancel|Deny)/.test(text)) return { kind: 'permission', message: 'Claude is waiting for a permission decision.' };
  if (/^\s*(?:Select model|Choose a model|Select a model)/im.test(text) && /(?:Esc to cancel|Enter to confirm)/i.test(text)) return { kind: 'model', message: 'Claude is showing its model picker.' };
  if (/^\s*(?:Current session|Usage limit reached|You.ve hit your limit|Limit reached)/im.test(text) && /(?:Current week|reset|Esc to cancel)/i.test(text)) return { kind: 'usage', message: 'Claude is showing its usage dialog or a usage limit.' };
  if (/^\s*(?:Sign in to Claude|Select login method|Choose how to sign in)/im.test(text)) return { kind: 'login', message: 'Claude needs sign-in in its terminal.' };
  // Any other choice screen: a selected row and a confirm or cancel footer, with no composer on the screen.
  if (CHOICE_ROW.test(text) && CHOICE_FOOTER.test(text) && !composer(screen)) {
    const first = firstScreenLine(text);
    return { kind: 'question', message: `Claude is asking a question Nakama does not know${first ? `: "${first}"` : ''}.` };
  }
  return null;
}

const RULE = /^─{8,}/;
/** What the CLI shows in an empty composer of a folder it has little history in. */
const TRY_PLACEHOLDER = /^Try\s*"[^"\r\n]+"$/;
const BUSY_FOOTER = /esc to interrupt|Enter to confirm|Esc to cancel/i;

/** The composer on the screen: the last prompt row with a rule right above it, the rows it holds, and what is under
 *  its closing rule. Undefined when the screen shows no such box. */
function composer(screen: string): { held: string[]; footer: string; prompt: number } | undefined {
  const lines = normalized(screen).split('\n');
  const prompt = lines.findLastIndex((line) => /^❯(?: |$)/.test(line));
  if (prompt < 1 || !RULE.test(lines[prompt - 1]!)) return undefined;
  const close = lines.findIndex((line, i) => i > prompt && RULE.test(line));
  if (close < 0) return undefined;
  return { held: [lines[prompt]!.slice(1), ...lines.slice(prompt + 1, close)], footer: lines.slice(close + 1).join('\n'), prompt };
}

/** The painted screen shows an empty composer: the one state a line may go in. Only the last prompt row and what
 *  follows are read; an earlier answer may hold any words.
 *
 *  `written` is the same frame with every dim cell blank (`ConversationTerminal.writtenText`). Claude Code 2.1.337
 *  greys a guessed next prompt into the empty composer after a conversational answer (seen on a second spoken turn,
 *  2026-12-06: `❯ I love playing games with chat`, every cell of it dim; kill keys leave it standing, and a paste over
 *  it lands alone). A held row that is blank as written is that suggestion, and the composer is empty. Everything
 *  else (the box, the footer, a blocking screen) is still judged on the painted screen; without `written`, a held
 *  row is held. */
export function claudeComposerIdle(screen: string, written?: string): boolean {
  if (claudeBlockingScreen(screen)) return false;
  const box = composer(screen);
  if (!box || box.held.length !== 1 || BUSY_FOOTER.test(box.footer)) return false;
  const row = box.held[0]!.trim();
  if (row === '' || TRY_PLACEHOLDER.test(row)) return true;
  return written !== undefined && onlySuggested(screen, written, box.prompt);
}

/** The prompt row of the painted screen is, as written, the prompt mark alone: the same frame (one row for each), the
 *  mark itself written, and nothing after it but blank cells. */
function onlySuggested(screen: string, written: string, prompt: number): boolean {
  const painted = normalized(screen).split('\n'), plain = normalized(written).split('\n');
  if (plain.length !== painted.length) return false;
  const row = plain[prompt]!;
  return /^❯(?: |$)/.test(row) && row.slice(1).trim() === '';
}

/** How Claude paints a longer paste, alone in the composer: for several lines it counts the lines after the first. */
const PASTED_PLACEHOLDER = /^\[Pasted text #\d+(?: \+(\d+) lines)?\]$/;
const unspaced = (text: string): string => text.replace(/\s+/g, '');

/**
 * The composer holds the WHOLE pasted text: nothing less, and not one character more. Seen on Claude Code 2.1.322
 * (the measurement session, and five pastes with no model turn):
 *  - a longer paste of several lines shows "[Pasted text #N +M lines]", M the count of lines after the first (five
 *    lines read "+4 lines", seven "+6"; `cli/pty/readiness.ts` has also seen one more than that);
 *  - a long single line (900 and 3,000 characters) shows "[Pasted text #N]", with no count;
 *  - a short paste (one line of 246 characters, two lines of 30) shows as itself, wrapped, its further rows
 *    indented, between the composer's two rules. Then the composer must hold exactly the pasted text, spaces and
 *    wraps aside.
 * A partial paint is none of them, however long it holds still. Claude's placeholder counts lines, never
 * characters, so it cannot say more than "this many lines went in": the exact receipt in the record is what proves
 * the line, and a line recorded differently ends the session unanswered.
 */
export function claudeComposerHoldsPaste(screen: string, text: string): boolean {
  const box = composer(screen);
  if (!box) return false;
  const shown = box.held.join('\n').trim();
  const placeholder = PASTED_PLACEHOLDER.exec(shown);
  const further = text.split('\n').length - 1;
  if (placeholder) return placeholder[1] === undefined ? further === 0 : further > 0 && [further, further + 1].includes(Number(placeholder[1]));
  const pasted = unspaced(text);
  return pasted.length > 0 && unspaced(shown) === pasted;
}

/** The fresh banner names the effort the persona chose. Only the first eight lines are the banner (the prototype's rule:
 *  a later paint may scroll it, and a conversation may hold any words). With no effort chosen there is nothing to confirm. */
export function claudeConfirmsBrain(lines: readonly string[], brain: ClaudeBrain): boolean {
  if (!brain.effort) return true;
  const named = /\bwith (low|medium|high|xhigh|max) effort\b/i.exec(normalized(lines.slice(0, 8).join('\n')));
  return named?.[1]!.toLowerCase() === brain.effort;
}

/** One line for the composer: the shared cleaned paste (`cli/providers/conversation/paste.ts`). A line that begins with a mark the
 *  input box acts on (`!` shell mode, `/`, `#`, `&`, `@`) is quoted there into plain text, whoever built it: the
 *  session's own control, not a caller's habit, and never a refusal of the turn. */
export function claudePaste(text: string): string {
  return conversationPaste(text);
}
