/**
 * How a Codex conversation session is launched and typed into. The transport shape is the conversation prototype's
 * (`lib/codex-native.mjs`: `launchArgs`, `idleComposer`, `validateText`, `encodePaste`); the
 * lock-down is Nakama's, written from the launch line measured on Codex 0.167.0,
 * since the prototype locks no tools down.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { conversationEnv } from '../../conversation/paste.js';
import { CODEX_TEXT_ONLY_FEATURES, codexPreferences } from '../guard.js';

/** The two things a persona may choose for its Codex; either may be left to the CLI. */
export interface ConversationBrain { model?: string; effort?: string }

/** The switch-offs every Codex line passes (guard.ts): the one list, shared with the per-turn line. */
const CONVERSATION_DISABLED_FEATURES: readonly string[] = CODEX_TEXT_ONLY_FEATURES;

/** The model and effort a persona's own args choose; nothing else in them is read. */
export function conversationBrain(personaArgs: readonly string[]): ConversationBrain {
  const chosen = codexPreferences(personaArgs);
  const brain: ConversationBrain = {};
  for (let i = 0; i < chosen.length; i += 2) {
    if (chosen[i] === '-m') brain.model = chosen[i + 1];
    else brain.effort = chosen[i + 1]!.split('=')[1];
  }
  return brain;
}

/** The measured line: read-only, never approving, no shell, code runner, goals, clock or web search, the persona
 *  notes by file, and every tool server the user has configured disabled by its bare name, so the Brain never
 *  reaches the user's own connectors (an empty table would merge). */
export function conversationLaunchArgs(brain: ConversationBrain, cwd: string, instructionsFile: string, mcpNames: readonly string[],
  options: ReadonlySet<string>): string[] {
  // `--no-daemon` keeps the session off the user's shared background server. A Codex from before that server
  // (0.153.2, seen 2026-12-01) has no such server and refuses the flag, exiting 2 at start: it is passed only when the
  // installed CLI's own help lists it (codexLongOptions).
  return [...(options.has(NO_DAEMON) ? [NO_DAEMON] : []), '--no-alt-screen', '-C', cwd,
    ...(brain.model ? ['-m', brain.model] : []),
    '-s', 'read-only', '-a', 'never',
    ...(brain.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(brain.effort)}`] : []),
    '-c', 'tui.animations=false', '-c', 'tui.status_line=["model-with-reasoning"]',
    '-c', 'hide_agent_reasoning=true', '-c', 'developer_instructions=""', '-c', 'project_doc_max_bytes=0',
    '-c', `model_instructions_file=${JSON.stringify(instructionsFile)}`, '-c', 'notify=[]', '-c', 'web_search="disabled"',
    ...CONVERSATION_DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
    ...mcpNames.flatMap((name) => ['-c', mcpServerOff(name)]),
  ];
}

/** A tool server name Codex's `-c` can address as a bare key. */
const ADDRESSABLE_MCP_NAME = /^[A-Za-z0-9_-]+$/;

/** Keeps the Brain off one of the user's own connectors. The key is bare: Codex does not merge a quoted key into the
 *  user's entry (measured on 0.167.0, 2026-12-01); it makes an entry with no transport, and the config fails to load
 *  with "invalid transport". A name the bare key cannot carry stops the start instead. */
function mcpServerOff(name: string): string {
  if (!ADDRESSABLE_MCP_NAME.test(name)) throw new Error(mcpNameUnaddressable(name));
  return `mcp_servers.${name}.enabled=false`;
}

/** The start's refusal for a tool server whose name Codex cannot switch off from the command line. */
export function mcpNameUnaddressable(name: string): string {
  return `Your Codex config has a tool server named "${name}", and Codex cannot switch that name off for the companion's Brain. `
    + 'Rename or remove that server in your Codex config. Conversation was not started.';
}

const NO_DAEMON = '--no-daemon';

/** The long options a help text lists: each one that opens an option row (after an optional short form), never a
 *  word inside a description. */
export function helpLongOptions(help: string): Set<string> {
  const found = new Set<string>();
  for (const match of help.matchAll(/^[ \t]*(?:-[A-Za-z0-9],[ \t]*)?(--[A-Za-z0-9][A-Za-z0-9-]*)/gm)) found.add(match[1]!);
  return found;
}

/** The long options the installed Codex itself lists in its `--help`: what decides the optional flags of the
 *  launch line, instead of a version guess. A help that cannot be read stops the launch: guessing would either kill
 *  an old Codex or put a new one on the shared background server. */
export async function codexLongOptions(command: string, cwd: string): Promise<Set<string>> {
  let stdout: string;
  try {
    ({ stdout } = await promisify(execFile)(command, ['--help'], {
      cwd, env: conversationEnv(), windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024,
    }));
  } catch { throw new Error(CODEX_OPTIONS_UNREAD); }
  const options = helpLongOptions(stdout);
  if (!options.has('--help')) throw new Error(CODEX_OPTIONS_UNREAD);
  return options;
}

export const CODEX_OPTIONS_UNREAD = "Could not read the installed Codex's options. Conversation was not started.";

/** The names of the tool servers in the user's Codex config, so each can be disabled by name. The listing itself
 *  can hold credentials: it is never logged and never returned. A listing that cannot be read stops the launch. */
export async function configuredMcpNames(command: string, cwd: string): Promise<string[]> {
  let stdout: string;
  try {
    ({ stdout } = await promisify(execFile)(command, ['mcp', 'list', '--json'], {
      cwd, env: conversationEnv(), windowsHide: true, timeout: 10_000, maxBuffer: 2 * 1024 * 1024,
    }));
  } catch { throw new Error('Could not inspect configured CLI tools. Conversation was not started.'); }
  let entries: unknown;
  try { entries = JSON.parse(stdout); } catch { entries = undefined; }
  if (!Array.isArray(entries) || entries.some((entry) => !entry || typeof entry.name !== 'string' || /[\x00-\x1f\x7f]/.test(entry.name))) {
    throw new Error('Unrecognized CLI tool configuration. Conversation was not started.');
  }
  return entries.map((entry) => entry.name as string).sort();
}

const COMPOSER_PLACEHOLDER = '› Ask Codex to do anything';
const BLOCKING = /esc to interrupt|trust this|sign in|approve|allow once|enter to continue/i;
const ANY_EFFORT = /\b(?:low|medium|high|xhigh|max|ultra)\b/i;

/** How Codex paints a long paste in its composer: the placeholder ends the prompt row, after any head it took as typed. */
const PASTED_PLACEHOLDER = /^(.*?)\[Pasted Content (\d+) chars\]$/;
const unspaced = (text: string): string => text.replace(/\s+/g, '');

/**
 * The composer holds the WHOLE pasted text: nothing less, and not one character more. Seen on Codex 0.167.0
 * (nine pastes with no model turn):
 *  - over 1,000 characters the composer shows "[Pasted Content N chars]", and N is the text's count of characters
 *    (code points: 2172 for a text of 2,174 UTF-16 units holding two emoji; a line break counts one). An Enter that
 *    reached Codex inside the paste shows as one more (2424 for 2,423), so only the exact count is the paste;
 *  - up to 1,000 characters it shows the text itself, wrapped, its further rows indented, the status line under it.
 *    Then the composer, from the prompt mark on, must begin with the pasted text, spaces and wraps aside;
 *  - on Codex 0.172.0 a long paste that BEGINS WITH "[" (the voice warm-up's "[voice warm-up — …]") is split when it
 *    is long (seen at 25,721 to 60,000 characters, not at 18,825; a paste beginning with a letter is not split at
 *    28,917): the "[" is taken as typed and the rest collapses, "[[Pasted Content 28916 chars]". The typed head plus
 *    the count is the whole text, so that shape is the paste: the head must be the text's own first characters and
 *    head plus count exactly its length. Anything else is still not the paste. The exact receipt in
 *    Codex's record still decides that the line was taken.
 * A partial paint is neither, however long it holds still.
 */
export function composerHoldsPaste(screen: string, text: string): boolean {
  const lines = screen.split('\n');
  const index = lines.findLastIndex((line) => /^\s*› /.test(line));
  if (index < 0) return false;
  const first = lines[index]!.replace(/^\s*› /, '');
  const placeholder = PASTED_PLACEHOLDER.exec(first.trim());
  if (placeholder) {
    const head = [...placeholder[1]!], chars = [...text];
    if (Number(placeholder[2]) + head.length === chars.length && chars.slice(0, head.length).join('') === head.join('')) return true;
  }
  const pasted = unspaced(text);
  return pasted.length > 0 && unspaced([first, ...lines.slice(index + 1)].join('\n')).startsWith(pasted);
}

/** The painted screen shows an empty composer with the status line under it: the one state a line may go in.
 *  Only the last prompt row and what follows are read; an earlier answer may hold any words. */
export function composerIdle(screen: string, brain: ConversationBrain): boolean {
  const lines = screen.split('\n');
  const index = lines.findLastIndex((line) => /^\s*› /.test(line));
  if (index < 0 || lines[index]!.trim() !== COMPOSER_PLACEHOLDER) return false;
  const tail = lines.slice(index + 1).join('\n');
  if (BLOCKING.test(tail)) return false;
  const status = tail.toLowerCase();
  if (brain.model && !status.includes(brain.model.toLowerCase())) return false;
  return brain.effort ? new RegExp(`\\b${brain.effort}\\b`, 'i').test(tail) : ANY_EFFORT.test(tail);
}
