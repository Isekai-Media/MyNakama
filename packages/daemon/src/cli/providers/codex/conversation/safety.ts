/**
 * What a running Codex conversation may declare and call. Nothing here is taken from the conversation prototype or the desktop
 * shell: neither enforces a tool surface (the prototype's "no hidden agents" is an instruction, not code). The measured
 * surface (Codex 0.167.0, Nakama's launch line, 2026-11-11): the same `additional_tools` record in
 * two "combined" sessions and in three conversation sessions.
 *
 * A Codex update may declare tools nobody measured. Declared is not called: the guard that holds is at call time
 * (`toolCallProblem`: a call to anything unmeasured stops the brain). So at start a new tool is let in and logged, and
 * a list is refused only for a tool of a dangerous family (`DANGEROUS_FAMILIES`) or a core tool the startup check
 * needs that is gone or changed (`MeasuredSurface.core`). Each refusal names the tool.
 *
 * The lock rests on one switch (`code_mode_host` off): `exec` is still declared, and every call to it must come
 * back with `EXEC_REFUSAL`. Helper agents (`collaboration`) are declared and live, and no flag removes them, so a
 * call to one is what Nakama stops. How a refusal reads on the persona's page is every brain's
 * (`../../conversation/refusal.ts`).
 *
 * The per-turn roles (chat, data, analyst) are judged by the same rules on their own, narrower list
 * (`TURN_SURFACE`): their line removes the helper agents too (`../guard.ts`), so `collaboration` declared there is
 * a switch that stopped working, and any call at all ends the turn (`turnCallProblem`, read in `../turnRecord.ts`).
 */
import { listedNames as listed, shownName as shown } from '../../conversation/refusal.js';

/** What the dead code runner answers to every call (measured, 26 characters, the whole output). */
export const EXEC_REFUSAL = 'code-mode host is disabled';

type Kind = 'custom' | 'function';
/** A declared list Nakama measured: its namespaces and tools, and each tool's kind. */
interface MeasuredSurface {
  readonly spaces: Readonly<Record<string, Readonly<Record<string, Kind>>>>;
  /** A declared list may hold fewer of these tools (a small model declares three of the four). Never more. */
  readonly fewerAllowed?: boolean;
  /** Tools the model catalog may add, each of its kind, that this list may hold or lack. None unless named. */
  readonly catalogTools?: Readonly<Record<string, Readonly<Record<string, Kind>>>>;
  /** "namespace.tool" -> kind: the tools this list cannot start without, of exactly this kind. */
  readonly core?: Readonly<Record<string, Kind>>;
}
const fnTools = (...names: string[]): Record<string, Kind> => Object.fromEntries(names.map((name) => [name, 'function' as const]));

/** The namespaces and tools a session declares, and each tool's kind. */
const MEASURED_SURFACE: Readonly<Record<string, Readonly<Record<string, Kind>>>> = {
  functions: { exec: 'custom', ...fnTools('wait', 'request_user_input', 'request_user_input_async') },
  collaboration: fnTools('followup_task', 'interrupt_agent', 'list_agents', 'send_message', 'spawn_agent', 'wait_agent'),
};
/**
 * The same session's list as Codex 0.177.1 declares it (four records of the conversation launch line): `request_user_input`
 * is gone, and `list_agent_models` is new. Its own declaration: it lists the models helper agents could be started on,
 * takes no arguments, and reads nothing else: no file, shell, network or agent. Declared, it is accepted as part of
 * this list only, exactly; a call to it is still a stop (`toolCallProblem` reads the calls a session may make from
 * `MEASURED_SURFACE`, where it is not).
 */
const MEASURED_SURFACE_0177: Readonly<Record<string, Readonly<Record<string, Kind>>>> = {
  functions: { exec: 'custom', ...fnTools('wait', 'request_user_input_async', 'list_agent_models') },
  collaboration: MEASURED_SURFACE.collaboration!,
};
/**
 * A tool the model catalog, not Codex's own switches, puts on the list: declared by Codex 0.167.0 when the model's
 * catalog entry names it in `experimental_supported_tools` (`~/.codex/models_cache.json`, fetched 2026-11-18:
 * gpt-6.2-sol and gpt-6.2-astra name it, the gpt-6 and gpt-5.6 families do not). Measured 2026-11-18 on the per-turn
 * line, whose `--ignore-user-config` falls to the catalog's default model gpt-6.2-sol: `--disable
 * send_message_to_user_async` does not take it off (the feature reads "under development, false" and the tool is
 * declared all the same), and only a replaced model catalog would. What it is (its own declaration and its handler,
 * `core/src/tools/handlers/send_message_to_user_async.rs`): one `message` string sent to the user mid-turn,
 * returning at once; no file, shell, network or agent. Codex 0.177.1 with gpt-6.3-astra declares it on the
 * conversation launch as well (measured 2026-12-11: the brain closed at start on this one name). It may be
 * declared or absent, of this kind, in this namespace only, on the per-turn list and on both conversation lists
 * (`catalogTools`). A call to it is still a stop (`toolCallProblem`): its words would reach the user past the
 * answer Nakama reads. While a conversation has declared it, the screen is not spoken (session.ts): the review
 * of 2026-11-18 refused the declaration because a side message could be said before the call row was read, and
 * muting the screen is what makes the declaration safe. A sibling name, another kind, another namespace, or a
 * second copy still stops the start. Any other tool that is not measured still stops the brain.
 */
const CATALOG_TOOLS: Readonly<Record<string, Readonly<Record<string, Kind>>>> = {
  functions: fnTools('send_message_to_user_async'),
};
/** The tools `exec` lists as nested in it. All are unreachable while the code runner is off. */
const MEASURED_NESTED: readonly string[] = ['apply_patch', 'list_mcp_resource_templates', 'list_mcp_resources', 'read_mcp_resource', 'clock__curr_time'];
/** `exec`'s declaration names each nested tool under a heading of this form. */
const NESTED_HEADING = /^### `([^`\n]+)`/gm;

/** The startup check's one `exec` call: without it, or of another kind, the code runner's refusal cannot be proven. */
const CORE: Readonly<Record<string, Kind>> = { 'functions.exec': 'custom' };
/**
 * What a tool nobody measured may not be, read from its name, its namespace and its kind: a tool that runs a shell,
 * writes files, reaches the network, starts or messages agents, or speaks to the user past the answer Nakama reads
 * (a conversation's screen is spoken as it appears, so a side message could be said before its call row is read).
 * Matched broadly on purpose: a harmless tool refused here costs a release; a dangerous one let in is never allowed.
 */
const DANGEROUS_FAMILIES: readonly (readonly [family: string, pattern: RegExp])[] = [
  ['a shell tool', /shell|terminal|command|bash|powershell|cmd|exec|process|spawn/i],
  ['a file-writing tool', /patch|write|edit|create|delete|remove|rename|move|mkdir|upload|save/i],
  ['a network tool', /web|http|fetch|url|browser|download|internet|socket|curl/i],
  ['an agent tool', /agent|delegate|subtask|followup/i],
  ['a side message to the user', /message|notify|speak|say|tell/i],
];
/** The family a tool nobody measured belongs to, or undefined for none. In the helper namespace every call is
 *  already a stop and its tools are agents by measure, so a new one there is judged on the other families only. */
function dangerOf(key: string, kind: string | undefined): string | undefined {
  const space = key.includes('.') ? key.split('.')[0]! : '';
  return DANGEROUS_FAMILIES.find(([family, pattern]) => !(space === HELPER_NAMESPACE && family === 'an agent tool')
    && pattern.test(`${key} ${kind ?? ''}`))?.[0];
}

const GOALS = ['create_goal', 'get_goal', 'update_goal'];
const WEB = 'web__run';
const HELPER_NAMESPACE = 'collaboration';
/** Own names only: a tool called `constructor` or `toString` is not a measured one. */
const helperTool = (name: string): boolean => Object.hasOwn(MEASURED_SURFACE[HELPER_NAMESPACE]!, name);

/** What a conversation session declares: the code runner's namespace and the helper agents, plus the catalog
 *  side-message tool, which may be absent. While that tool is declared the screen is not spoken, and a call stops. */
export const CONVERSATION_SURFACE: MeasuredSurface = { spaces: MEASURED_SURFACE, core: CORE, catalogTools: CATALOG_TOOLS };
/** Every list a conversation session was measured declaring, oldest first. The catalog tool may be on any of them. */
export const CONVERSATION_SURFACES: readonly MeasuredSurface[] = [
  CONVERSATION_SURFACE,
  { spaces: MEASURED_SURFACE_0177, core: CORE, catalogTools: CATALOG_TOOLS },
];
/** What a per-turn role declares, measured on Codex 0.167.0: the code runner's
 *  namespace alone. Four tools on the persona's model, three on the small one, plus the catalog tool its line falls
 *  to with the catalog's default model. */
export const TURN_SURFACE: MeasuredSurface = { spaces: { functions: MEASURED_SURFACE.functions! }, fewerAllowed: true, catalogTools: CATALOG_TOOLS };

/**
 * Why a declared tool list must not start, in plain words; undefined when it may. Against several lists it passes
 * when it passes against one, and the reason given is the one against the closest (the fewest tools off).
 */
export function surfaceProblem(tools: unknown, surface: MeasuredSurface | readonly MeasuredSurface[] = CONVERSATION_SURFACES): string | undefined {
  const surfaces: readonly MeasuredSurface[] = Array.isArray(surface) ? surface : [surface as MeasuredSurface];
  let closest: { text: string; off: number } | undefined;
  for (const one of surfaces) {
    const problem = problemAgainst(tools, one);
    if (!problem) return undefined;
    if (!closest || problem.off < closest.off) closest = problem;
  }
  return closest?.text;
}

/** The reason against one list, and how many tools it is off by (a switch-off named first counts as the most). */
function problemAgainst(tools: unknown, surface: MeasuredSurface): { text: string; off: number } | undefined {
  const text = problemText(tools, surface);
  return typeof text === 'string' ? { text, off: Number.MAX_SAFE_INTEGER } : text;
}

/**
 * Why a declared tool list is not this measured one, in plain words; undefined when it is exactly that list.
 * The three switch-offs the launch line asks for (the clock, goals, web search) are read here, from the record,
 * and named first: a launch flag that stopped working shows up as its tool coming back. So are the helper agents,
 * on a list that was measured without them.
 */
function problemText(tools: unknown, surface: MeasuredSurface): string | { text: string; off: number } | undefined {
  const measuredSpace = (space: string): boolean => Object.hasOwn(surface.spaces, space);
  const list = readList(tools);
  if (typeof list === 'string') return list;
  const { declared, namespaces, toolCount, nested } = list;
  if (namespaces.includes('clock')) return 'the clock tool is on, though the launch switches it off.';
  if (nested?.some((name) => GOALS.includes(name))) return 'goals are on, though the launch switches them off.';
  if (nested?.includes(WEB)) return 'web search is on, though the launch switches it off.';
  if (!measuredSpace(HELPER_NAMESPACE) && namespaces.includes(HELPER_NAMESPACE)) return 'helper agents are on, though the launch switches them off.';

  if (new Set(namespaces).size !== namespaces.length || declared.size !== toolCount) return { text: 'its tool list declares a namespace or a tool twice.', off: 1 };
  if (!surface.core) return exactProblem(declared, namespaces, nested, surface);
  const { extra, missing, otherKind } = compare(declared, namespaces, nested, surface);
  const dangerous = extra.map((key) => [key, dangerOf(key, declared.get(key))] as const).filter(([, family]) => family);
  const parts = [...new Set(dangerous.map(([, family]) => family!))]
    .map((family) => `${family}: ${listed(dangerous.filter(([, f]) => f === family).map(([key]) => key))}`);
  const reasons = [parts.length ? `it declares a tool Nakama never allows (${parts.join('; ')})` : '',
    missing.length ? `it no longer declares ${listed(missing)}, which the startup check needs` : '',
    otherKind.length ? `it declares ${listed(otherKind)} as another kind than the startup check needs` : ''].filter(Boolean);
  if (!reasons.length) return undefined;
  return { text: `${reasons.join('; ')}.`, off: dangerous.length + missing.length + otherKind.length };
}

interface DeclaredList { declared: Map<string, string>; namespaces: string[]; toolCount: number; nested: string[] | undefined }
/** A declared list's tools ("namespace.tool" -> kind), its namespaces, and the tools `exec` lists nested in it; or why it cannot be read. */
function readList(tools: unknown): DeclaredList | string {
  if (!Array.isArray(tools) || !tools.length) return 'Codex declared no readable tool list.';
  const list: DeclaredList = { declared: new Map(), namespaces: [], toolCount: 0, nested: undefined };
  for (const space of tools) {
    if (!space || typeof space.name !== 'string' || !Array.isArray(space.tools)) return 'Codex declared a tool list Nakama cannot read.';
    list.namespaces.push(space.name);
    for (const tool of space.tools) {
      if (!tool || typeof tool.name !== 'string') return 'Codex declared a tool list Nakama cannot read.';
      list.declared.set(`${space.name}.${tool.name}`, String(tool.type));
      list.toolCount++;
      if (space.name === 'functions' && tool.name === 'exec') list.nested = [...String(tool.description ?? '').matchAll(NESTED_HEADING)].map((match) => match[1]!);
    }
  }
  return list;
}

/** An allow-list (a list with no `core`, the per-turn roles'): why the declared list is not exactly this one. */
function exactProblem(declared: ReadonlyMap<string, string>, namespaces: readonly string[], nested: readonly string[] | undefined, surface: MeasuredSurface):
  { text: string; off: number } | undefined {
  const measuredSpace = (space: string): boolean => Object.hasOwn(surface.spaces, space);
  const { optional, expected } = measuredTools(surface);
  const extra = [...namespaces.filter((space) => !measuredSpace(space)),
    ...[...declared.keys()].filter((key) => !expected.has(key) && !optional.has(key) && measuredSpace(key.split('.')[0]!)),
    ...(nested ?? []).filter((name) => !MEASURED_NESTED.includes(name))];
  const missing = surface.fewerAllowed ? [] : [...Object.keys(surface.spaces).filter((space) => !namespaces.includes(space)),
    ...[...expected.keys()].filter((key) => !declared.has(key) && namespaces.includes(key.split('.')[0]!)),
    ...MEASURED_NESTED.filter((name) => nested && !nested.includes(name))];
  const otherKind = [...expected, ...optional].filter(([key, kind]) => declared.has(key) && declared.get(key) !== kind).map(([key]) => key);
  if (!extra.length && !missing.length && !otherKind.length) return undefined;
  const parts = [extra.length ? `not expected: ${listed(extra)}` : '', missing.length ? `missing: ${listed(missing)}` : '',
    otherKind.length ? `of another kind: ${listed(otherKind)}` : ''].filter(Boolean);
  return { text: `its tool list is not the one Nakama measured (${parts.join('; ')}).`, off: extra.length + missing.length + otherKind.length };
}

/** A measured list's own tools and the catalog tools it may hold, each "namespace.tool" -> kind. */
function measuredTools(surface: MeasuredSurface): { expected: Map<string, Kind>; optional: Map<string, Kind> } {
  const measuredSpace = (space: string): boolean => Object.hasOwn(surface.spaces, space);
  const keyed = (spaces: Readonly<Record<string, Readonly<Record<string, Kind>>>>): [string, Kind][] =>
    Object.entries(spaces).filter(([space]) => measuredSpace(space)).flatMap(([space, entries]) => Object.entries(entries).map(([tool, kind]): [string, Kind] => [`${space}.${tool}`, kind]));
  return { expected: new Map(keyed(surface.spaces)), optional: new Map(keyed(surface.catalogTools ?? {})) };
}

/** The tools a declared list holds that this measured list does not (any namespace, and nested in `exec`), and its core tools gone or of another kind. */
function compare(declared: ReadonlyMap<string, string>, namespaces: readonly string[], nested: readonly string[] | undefined, surface: MeasuredSurface):
  { extra: string[]; missing: string[]; otherKind: string[] } {
  const measuredSpace = (space: string): boolean => Object.hasOwn(surface.spaces, space);
  const { optional, expected } = measuredTools(surface);
  const extra = [...namespaces.filter((space) => !measuredSpace(space)),
    ...[...declared.keys()].filter((key) => !expected.has(key) && !optional.has(key)),
    ...(nested ?? []).filter((name) => !MEASURED_NESTED.includes(name))];
  const core = Object.entries(surface.core ?? {});
  const missing = core.filter(([key]) => !declared.has(key)).map(([key]) => key);
  const otherKind = [...core, ...optional].filter(([key, kind]) => declared.has(key) && declared.get(key) !== kind).map(([key]) => key);
  return { extra, missing, otherKind };
}

/** The declared list holds the catalog side-message tool, of its measured kind. A conversation that does
 *  leaves the screen unspoken (session.ts). A wrong kind is not this: the list is refused before it is asked. */
export function declaresSideMessage(tools: unknown): boolean {
  const list = readList(tools);
  if (typeof list === 'string') return false;
  return Object.entries(CATALOG_TOOLS.functions!).some(([name, kind]) => list.declared.get(`functions.${name}`) === kind);
}

/**
 * The tools a declared list holds that no measured list does, by name, against the closest list: let in at start, and
 * a call to any of them stops the brain. Empty for a list that is not readable or must not start.
 */
export function unmeasuredTools(tools: unknown, surface: MeasuredSurface | readonly MeasuredSurface[] = CONVERSATION_SURFACES): string[] {
  const list = readList(tools);
  if (typeof list === 'string' || surfaceProblem(tools, surface) !== undefined) return [];
  const surfaces: readonly MeasuredSurface[] = Array.isArray(surface) ? surface : [surface as MeasuredSurface];
  const each = surfaces.map((one) => compare(list.declared, list.namespaces, list.nested, one).extra);
  return (each.reduce((fewest, next) => (next.length < fewest.length ? next : fewest))).map(shown);
}

/**
 * Why a row of the record that is a tool call must stop the conversation; undefined for a row that is no call,
 * for `exec` (its result is judged where it arrives) and for the measured tools that do nothing.
 * The reason carries the call's name and never its arguments.
 */
export function toolCallProblem(payload: Record<string, unknown>): string | undefined {
  const type = String(payload.type ?? '');
  if (!type.endsWith('_call')) return undefined;
  const name = typeof payload.name === 'string' ? payload.name : '';
  const namespace = typeof payload.namespace === 'string' ? payload.namespace : '';
  const full = namespace ? `${namespace}.${name}` : name;
  if (namespace === HELPER_NAMESPACE || helperTool(name)) {
    return `Codex tried to use a helper agent (${shown(namespace === HELPER_NAMESPACE ? full : `${HELPER_NAMESPACE}.${name}`)}), which Nakama does not allow.`;
  }
  if ((!namespace || namespace === 'functions') && Object.hasOwn(CATALOG_TOOLS.functions!, name)) {
    return `Codex tried to send a side message (${shown(`functions.${name}`)}), which Nakama does not allow: its words would skip the answer Nakama reads.`;
  }
  const kind = (!namespace || namespace === 'functions') && Object.hasOwn(MEASURED_SURFACE.functions!, name) ? MEASURED_SURFACE.functions![name] : undefined;
  if (kind && type === (kind === 'custom' ? 'custom_tool_call' : 'function_call')) return undefined;
  return `Codex called a tool Nakama never measured (${shown(full) === '(unnamed)' ? shown(type) : shown(full)}).`;
}

/**
 * Why a row of a per-turn role's record that is a tool call ends the turn: every call does. A per-turn role has
 * no startup check to make a call for, and what is left on its list does nothing, so a call is never expected.
 * The reason carries the call's name and never its arguments.
 */
export function turnCallProblem(payload: Record<string, unknown>): string | undefined {
  if (!String(payload.type ?? '').endsWith('_call')) return undefined;
  return toolCallProblem(payload) ?? `Codex called a tool (${toolCallName(payload)}), which Nakama does not allow on a per-turn role.`;
}

/** The name a helper call is logged by. */
export function toolCallName(payload: Record<string, unknown>): string {
  const namespace = typeof payload.namespace === 'string' && payload.namespace ? `${payload.namespace}.` : '';
  return shown(`${namespace}${typeof payload.name === 'string' ? payload.name : ''}`);
}

export const isHelperCall = (payload: Record<string, unknown>): boolean =>
  String(payload.type ?? '').endsWith('_call') && (payload.namespace === HELPER_NAMESPACE || helperTool(String(payload.name ?? '')));

/** Nakama's own safety rules as one text: what is measured and what counts as a refusal. A remembered canary
 *  pass is kept under its hash (canaryCache.ts), so a Nakama that measures differently proves again. */
export function safetyRulesText(): string {
  return JSON.stringify([EXEC_REFUSAL, MEASURED_SURFACE, MEASURED_SURFACE_0177, CATALOG_TOOLS, MEASURED_NESTED, GOALS, WEB, HELPER_NAMESPACE, CORE,
    DANGEROUS_FAMILIES.map(([family, pattern]) => [family, pattern.source])]);
}
