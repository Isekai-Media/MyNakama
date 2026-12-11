/** Codex companions are text-only. Caller args are an allowlist of model/effort,
 * never a blacklist of permission switches. The CLI's code executor is disabled
 * as well as shell, connectors, plugins and local context discovery.
 * Since 2026-11-12 every Codex line also switches goals and the clock off, the per-turn
 * line removes the helper-agent tools, and a per-turn turn writes a record (no `--ephemeral`), because its JSON
 * events report no tool call and the record is the one place a call can be read (turnRecord.ts).
 * No version number is pinned: whether an installed Codex accepts these flags is proven by
 * running them once (cli/functionCheck), and a CLI that rejects one says so itself. */
export const CODEX_DISABLED_FEATURES = [
  'shell_tool', 'unified_exec', 'shell_snapshot', 'apps', 'plugins', 'remote_plugin',
  'hooks', 'multi_agent', 'multi_agent_v2', 'view_image', 'image_generation',
  'browser_use', 'browser_use_external', 'computer_use', 'code_mode', 'code_mode_host',
  'memories', 'skill_search', 'skill_mcp_dependency_install', 'tool_suggest',
  'workspace_dependencies',
] as const;

/** The same switch-offs plus goals and the clock, which the step-one measurement added: what every Codex line
 *  passes, per turn and in a conversation session. `incremental_tools` is never here: switched off, it hides the
 *  tool list from the record while the tools still work. */
export const CODEX_TEXT_ONLY_FEATURES: readonly string[] = [...CODEX_DISABLED_FEATURES, 'goals', 'sleep_tool'];

/** Takes the six helper-agent tools (`collaboration`) off the declared list. Measured on Codex 0.167.0: 11 tools
 *  with the two `multi_agent` feature switches alone, 4 with this key. A Codex that does not know the key refuses
 *  to load its config and says so itself. */
const CODEX_NO_HELPER_TOOLS = 'features.multi_agent_v2.disable_native_tools=true';

/** Only these two preferences may enter a managed Codex invocation. */
export function codexPreferences(args: readonly string[]): string[] {
  let model: string | undefined;
  let effort: string | undefined;
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const arg = args[i]!;
    const eq = arg.indexOf('=');
    const flag = eq < 0 ? arg : arg.slice(0, eq);
    if (!['-m', '--model', '-c', '--config'].includes(flag)) continue;
    if (eq < 0 && args[i + 1] === '--') break;
    const value = eq < 0 ? args[++i] : arg.slice(eq + 1);
    if (value && ['-m', '--model'].includes(flag) && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(value)) model = value;
    if (value && ['-c', '--config'].includes(flag) && /^model_reasoning_effort=(low|medium|high|xhigh)$/.test(value)) effort = value;
  }
  return [...(model ? ['-m', model] : []), ...(effort ? ['-c', effort] : [])];
}

export function codexGuardArgs(args: readonly string[]): string[] {
  return ['exec', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
    '--json', '--color', 'never', '--sandbox', 'read-only',
    '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', 'project_doc_max_bytes=0', '-c', 'mcp_servers={}',
    ...CODEX_TEXT_ONLY_FEATURES.flatMap(feature => ['--disable', feature]),
    '-c', CODEX_NO_HELPER_TOOLS,
    ...codexPreferences(args), '-'];
}
