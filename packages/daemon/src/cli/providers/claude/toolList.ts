/**
 * THE BRAIN'S TOOL LIST ON CLAUDE (the tool-list wall). Claude Code began declaring
 * tools beside the Brain's five file tools (2.1.333: `advisor`, `DeferredToolPlaceholder`, `EndConversation`).
 * `--tools=`, `--disallowed-tools` and a settings `deny` drop none of them (15 scratch launches).
 *  - A tool that a NARROW switch drops is switched off at the Brain's spawn (`BRAIN_SWITCH_OFFS`).
 *  - A tool that only a broad switch reaches is never switched off that way: the broad switches move every remote
 *    flag of someone else's CLI (`BROAD_SWITCHES`, never set). Each one is admitted by name, or not.
 *  - Every other tool the CLI declares stops the session (`toolSurface.ts`), and the stop names it.
 */

/** A tool the Brain's CLI may declare beside its file tools: admitted by name only, by a ruling. */
interface AdmittedTool { name: string; reason: string; ruledBy: string }

/** Nothing joins this list without a ruling. */
export const ADMITTED_TOOLS: readonly AdmittedTool[] = [
  { name: 'EndConversation', reason: "ends only its own session; the CLI's own way to end an abusive session", ruledBy: 'ruling of 2026-11-30: admitted by name' },
];

/** The admitted tool that ends the conversation: a call of it is not a stop (`toolSurface.ts`, `conversation/session.ts`). */
export const END_CONVERSATION = 'EndConversation';

export const admitted = (name: string): boolean => ADMITTED_TOOLS.some((tool) => tool.name === name);

/** The two narrow switch-offs, each read by the CLI's own code (2.1.333): `advisor` is enabled only while
 *  `CLAUDE_CODE_DISABLE_ADVISOR_TOOL` is unset; `DeferredToolPlaceholder` exists only while deferred tool loading is
 *  on (`ENABLE_TOOL_SEARCH`). Neither touches anything else. */
export const BRAIN_SWITCH_OFFS: Readonly<Record<string, string>> = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1', ENABLE_TOOL_SEARCH: 'false' };

/** Never set for the Brain (ruling): each puts every remote feature flag of the CLI on its coded default. */
export const BROAD_SWITCHES = ['DISABLE_GROWTHBOOK', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] as const;

/** The Brain's spawn env: the base env, without the broad switches whatever set them, plus the narrow switch-offs. */
export function brainSpawnEnv<E extends Readonly<Record<string, string | undefined>>>(base: E): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base };
  for (const name of BROAD_SWITCHES) delete env[name];
  return { ...env, ...BRAIN_SWITCH_OFFS };
}

/** What the Brain's CLI declared on the last measured version, under the switch-offs (the default model; haiku
 *  declares the same without `EndConversation`). A later CLI that declares otherwise is a stop that names the tool. */
export const MEASURED_BRAIN_DECLARED = { cli: '2.1.333', tools: ['Edit', 'EndConversation', 'Glob', 'Grep', 'Read', 'Write'] } as const;
/** The same, live, for the read-only Brain Nakama runs (its notes read only): one turn through the converse door on a
 *  scratch home, 2026-11-30, sonnet. */
export const MEASURED_READ_ONLY_BRAIN_DECLARED = { cli: '2.1.333', tools: ['EndConversation', 'Glob', 'Grep', 'Read'] } as const;
