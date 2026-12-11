/**
 * Grok companions are text-only (probed on grok 1.0.60, 2026-10-20). Persona args are an
 * allowlist of model and effort; everything else is Nakama's:
 *  - headless, one turn, the prompt from a private UTF-8 file (Grok's headless mode reads no stdin);
 *  - no tools: an allowlist of one tool that the denylist then removes, plus the always-on MCP
 *    meta-tools and subagents removed (the init frame reports `tools: []`);
 *  - deny-by-default permissions and a deny rule for every tool family. The Read rule also stops
 *    Grok attaching a file named with `@path` in the prompt, which it does even with no tools;
 *  - a short system prompt of Nakama's instead of Grok's coding-agent one (4,779 → 43 input tokens);
 *  - Claude and Cursor compatibility sources, memory, subagents and web fetch off by environment.
 * Grok has no switch that ignores the user's own ~/.grok/config.toml, and its OS sandbox does not
 * run on Windows; the empty toolset is the boundary, and a turn that is offered a tool is refused. A turn the web gate
 * opened (cli/providers/webGate) gets `web_search` alone; WebFetch stays denied and GROK_WEB_FETCH stays 0.
 */

/** Allowlisted, then removed by the denylist (which wins), so the built-in toolset is empty. */
const PLACEHOLDER_TOOL = 'todo_write';
/** Tools Grok keeps after an allowlist unless denied by name. */
const GROK_ALWAYS_ON_TOOLS = ['search_tool', 'use_tool', 'workflow', 'spawn_subagent', 'Agent'] as const;
/** Every tool family Grok's permission rules name. */
const GROK_DENY_RULES = ['Bash', 'Edit', 'Write', 'Read', 'Grep', 'WebFetch', 'MCPTool'] as const;

export const GROK_SYSTEM_PROMPT = 'You are a text-only companion. You have no tools, files or commands. '
  + 'Follow the persona instructions and the reply markers given in the message.';
/** A turn the web gate opened: told of its one tool, or the model believes the line above and never searches
 *  (live, grok 1.0.104, 2026-12-06: offered web_search, answered "NO SEARCH"). */
export const GROK_WEB_SYSTEM_PROMPT = 'You are a companion with one tool: web_search, for current facts the streamer asks about. '
  + 'You have no files or commands. Follow the persona instructions and the reply markers given in the message.';

/** Off for every companion turn: the Claude and Cursor harness sources, memory, subagents, web fetch. */
export const GROK_GUARD_ENV: Readonly<Record<string, string>> = Object.fromEntries([
  ...['CLAUDE', 'CURSOR'].flatMap((vendor) => ['AGENTS', 'HOOKS', 'MCPS', 'RULES', 'SKILLS']
    .map((part) => [`GROK_${vendor}_${part}_ENABLED`, '0'])),
  ['GROK_MEMORY', '0'], ['GROK_SUBAGENTS', '0'], ['GROK_WEB_FETCH', '0'],
]);

const GROK_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;

const MODEL_FLAGS = ['-m', '--model'];
const EFFORT_FLAGS = ['--reasoning-effort', '--effort'];

/** Only these two preferences may enter a managed Grok invocation. */
export function grokPreferences(args: readonly string[]): string[] {
  let model: string | undefined;
  let effort: string | undefined;
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const arg = args[i]!;
    const eq = arg.indexOf('=');
    const flag = eq < 0 ? arg : arg.slice(0, eq);
    if (!MODEL_FLAGS.includes(flag) && !EFFORT_FLAGS.includes(flag)) continue;
    if (eq < 0 && args[i + 1] === '--') break;
    const value = eq < 0 ? args[++i] : arg.slice(eq + 1);
    if (value && MODEL_FLAGS.includes(flag) && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(value)) model = value;
    if (value && EFFORT_FLAGS.includes(flag) && (GROK_EFFORTS as readonly string[]).includes(value)) effort = value;
  }
  return [...(model ? ['-m', model] : []), ...(effort ? ['--reasoning-effort', effort] : [])];
}

/** Grok's own web lookup (probed on grok 1.0.104, 2026-12-06): offered only as this one tool, on a turn the web gate
 *  opened (cli/providers/webGate). Its searches and the pages they open run on xAI's side, inside the same tool. */
export const GROK_WEB_TOOL = 'web_search';

/** `web`: this one turn may use Grok's web lookup, because the web gate said so. Absent or false: no web at all. */
export function grokGuardArgs(args: readonly string[], promptFile: string, web = false): string[] {
  return ['--prompt-file', promptFile, '--verbatim',
    '--output-format', 'streaming-messages-json', '--max-turns', '1',
    '--no-auto-update', '--no-subagents', '--no-plan', ...(web ? [] : ['--disable-web-search']),
    '--tools', web ? `${PLACEHOLDER_TOOL},${GROK_WEB_TOOL}` : PLACEHOLDER_TOOL, '--disallowed-tools', [PLACEHOLDER_TOOL, ...GROK_ALWAYS_ON_TOOLS].join(','),
    '--permission-mode', 'dontAsk', ...GROK_DENY_RULES.flatMap((rule) => ['--deny', rule]),
    '--system-prompt-override', web ? GROK_WEB_SYSTEM_PROMPT : GROK_SYSTEM_PROMPT,
    ...grokPreferences(args)];
}

/** U+FF20 FULLWIDTH COMMERCIAL AT: reads as "@" but is not Grok's file-attach operator. */
const INERT_AT = '＠';

/** `@path` attaches a local file in Grok's prompt syntax: no "@" reaches the CLI as an operator. */
export function neutralizeGrokPrompt(text: string): string {
  return text.replaceAll('@', INERT_AT);
}
