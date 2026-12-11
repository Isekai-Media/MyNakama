/**
 * Which permission rules the installed Claude Code actually matches. A rule the
 * CLI never matches protects nothing and still reads like a wall, so every rule Nakama writes (`guard.ts`, the other
 * roles' deny-all file; `brainFiles.ts`, the Brain's settings file) is held to this grammar by its tests.
 *
 * Measured on Claude Code 2.1.333 from its own start-up warnings, with the Brain's real settings file loaded:
 *   - `Deny rule Write(//c/…/**) never matches · use Edit(//c/…/**)`: a path rule on Write is dead; Edit's covers it;
 *   - `Deny rule Glob(//c/…/**) never matches · use Read(//c/…/**)`: a path rule on Glob is dead; Read's covers it;
 *   - `Deny rule REPL matches no tool · check for typos`: there is no REPL tool.
 * A path rule on Read, Edit and Grep drew no warning, and neither did a bare name of a real tool. Proven by attempts
 * that must fail on that version: a Write under the persona folder was refused as "in a directory that is denied by your
 * permission settings" (the Edit rule) and a Glob as "Permission to read … has been denied" (the Read rule).
 */

/** The tools a path-scoped rule (`Tool(//path/**)`) may name and still match. */
export const CLAUDE_PATH_RULE_TOOLS = ['Read', 'Edit', 'Grep'] as const;

/** A path rule's tool the CLI says never matches, and the tool whose rule covers it instead. */
const CLAUDE_PATH_RULE_COVERED_BY: Readonly<Record<string, string>> = { Write: 'Edit', NotebookEdit: 'Edit', Glob: 'Read' };

/** Built-in tool names a bare rule may deny on 2.1.333 (none drew a warning). `REPL` is not one. */
const CLAUDE_TOOL_NAMES = ['Bash', 'PowerShell', 'Read', 'Write', 'Edit', 'NotebookEdit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'Agent'] as const;

const RULE = /^([A-Za-z]+)(?:\((.*)\))?$/;

/** Why the installed CLI would never match this rule, in its own words; undefined for a rule that matches. */
export function deadClaudeRule(rule: string): string | undefined {
  const m = RULE.exec(rule);
  if (!m) return `${rule} is not a rule Claude reads`;
  const [, tool, scope] = m as unknown as [string, string, string | undefined];
  if (!(CLAUDE_TOOL_NAMES as readonly string[]).includes(tool)) return `${rule} matches no tool`;
  if (scope === undefined) return undefined;
  // Only path rules were measured; a command or domain rule (`Bash(npm …)`, `WebFetch(domain:…)`) is not Nakama's form.
  if (!/^(?:\/\/|\/|~\/|\.\/)/.test(scope)) return `${rule} is not a path rule, and Nakama writes no other scoped form`;
  if ((CLAUDE_PATH_RULE_TOOLS as readonly string[]).includes(tool)) return undefined;
  const instead = CLAUDE_PATH_RULE_COVERED_BY[tool];
  return `${rule} never matches${instead ? ` · use ${instead}(${scope})` : ''}`;
}
