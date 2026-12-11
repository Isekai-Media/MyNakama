/**
 * The companion CLI: which installed AI CLI, model and effort the persona sessions run on.
 * Detection lists every install on the user's PATH with a version call each (never a prompt,
 * never a token) and pins no version number. Codex alone is the exception: it reports ONE install, the newest copy
 * that starts (providers/codex/installs.ts, the finder its launch uses too), and offers no pick. The choice
 * is validated against what was detected, saved in settings, and applied to the persona's
 * launch command on its next session.
 */
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PersonaCli } from '../personas/types.js';
import { adapterForCommand, CLI_ADAPTERS, findCliAdapter, type CliAdapterId, type CliFlag, type CliOption } from './adapters.js';
import type { CompanionCliChoice, CompanionCliStatus, CompanionRefusal } from './companionTypes.js';
import { readCliVersion } from './version.js';
import { findProvider, roleTransport } from './providers/registry.js';
import { resolveAllPaths, retainedInstall } from './path.js';
import { findNewestCodex, type CodexInstall } from './providers/codex/installs.js';
import { logger } from '../core/logger.js';
import type { ConversationAgentConfig, PersonaBrainRuntime } from './conversationAgent.js';

/** One precedence rule for launch, refusal and the runtime label. */
export function effectiveBrain(persona: { brain?: ConversationAgentConfig }, fallback?: CompanionCliChoice): CompanionCliChoice | undefined {
  return persona.brain ? { cli: persona.brain.provider, model: persona.brain.model, effort: persona.brain.effort } : fallback;
}

export function describeBrain(cli: PersonaCli): PersonaBrainRuntime {
  const adapter = adapterForCommand(cli.command);
  const provider = adapter && findProvider(adapter.id);
  const voice = roleTransport(provider || undefined, 'conversation');
  const terminal = voice.kind === 'session' ? voice.provider.conversation.terminal : undefined;
  return { command: cli.command, label: adapter?.label.replace(/ (CLI|Code)$/, '') ?? cli.command,
    transport: provider?.transport === 'turn' ? 'exec' : 'pty', args: [...cli.args],
    ...(terminal ? { voiceTerminal: { cols: terminal.cols, rows: terminal.rows } } : {}) };
}

export type { CompanionCliChoice, CompanionCliStatus } from './companionTypes.js';
export { adapterForCommand } from './adapters.js';

type CompanionChoiceResult = { ok: true; choice: CompanionCliChoice } | { ok: false; reason: string };

// ── launch ───────────────────────────────────────────────────────────────────

const flagNames = (spec: CliFlag): string[] => [spec.flag, ...(spec.aliases ?? [])];

/** Drop a flag (and its value) the choice now owns; everything after `--` is literal input. */
export function stripFlag(args: readonly string[], spec: CliFlag): string[] {
  const names = new Set(flagNames(spec));
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') return [...out, ...args.slice(i)];
    const eq = arg.indexOf('=');
    const name = arg.startsWith('-') && eq > 0 ? arg.slice(0, eq) : arg;
    if (!names.has(name)) { out.push(arg); continue; }
    const inline = name !== arg;
    const value = inline ? arg.slice(eq + 1) : args[i + 1];
    if (spec.valuePrefix && !value?.startsWith(spec.valuePrefix)) { out.push(arg); continue; }
    if (!inline && value !== undefined && !value.startsWith('-')) i++;
  }
  return out;
}

export const emit = (spec: CliFlag, value: string): string[] => [spec.flag, `${spec.valuePrefix ?? ''}${value}`];

/** The persona's CLI with the companion choice applied; unchanged when nothing usable is chosen. */
export function companionLaunch(persona: PersonaCli, choice: CompanionCliChoice | undefined): PersonaCli {
  const adapter = choice && findCliAdapter(choice.cli);
  if (!choice || !adapter) return persona;
  let rest = adapterForCommand(persona.command)?.id === adapter.id ? persona.args : [];
  const chosen: string[] = [];
  if (choice.model) { rest = stripFlag(rest, adapter.model); chosen.push(...emit(adapter.model, choice.model)); }
  if (choice.effort && adapter.effort) { rest = stripFlag(rest, adapter.effort); chosen.push(...emit(adapter.effort, choice.effort)); }
  return { ...persona, command: adapter.command, args: [...chosen, ...rest] };
}

// ── validation ───────────────────────────────────────────────────────────────

const pickable = (value: unknown, options: readonly CliOption[]): boolean =>
  value === null || (typeof value === 'string' && options.some((o) => o.id === value));

/** A choice is saved only when its CLI was detected, can be launched, and offers that model and effort. */
export function validateCompanionChoice(input: unknown, statuses: readonly CompanionCliStatus[]): CompanionChoiceResult {
  if (!input || typeof input !== 'object') return { ok: false, reason: 'a choice needs cli, model and effort' };
  const { cli, model = null, effort = null } = input as Record<string, unknown>;
  const adapter = findCliAdapter(cli);
  if (!adapter) return { ok: false, reason: `unknown CLI '${String(cli)}'` };
  const status = statuses.find((s) => s.id === adapter.id);
  if (!status?.installed) return { ok: false, reason: `${adapter.label} was not detected on this machine (re-detect after installing it)` };
  if (!status.launchable) return { ok: false, reason: status.unavailableReason ?? `${adapter.label} is detected, but Nakama cannot recognise its readiness yet, so a persona session on it could not take input` };
  if (!pickable(model, adapter.model.options)) return { ok: false, reason: `${adapter.label} has no model '${String(model)}'` };
  if (!pickable(effort, adapter.effort?.options ?? [])) return { ok: false, reason: `${adapter.label} has no effort '${String(effort)}'` };
  return { ok: true, choice: { cli: adapter.id, model: model as string | null, effort: effort as string | null } };
}

// ── refusal and first run ────────────────────────────────────────────────────

const WHERE_TO_CHOOSE = 'Choose one in Settings › Companion brain.';
const SUPPORTED_NAMES = 'Claude Code, Codex or Grok';

/**
 * Why the companion cannot start, in plain words, or null when it can. The saved choice wins;
 * with none saved the persona's own CLI is the choice, and a command Nakama does not manage is
 * never blocked by detection.
 */
export function companionRefusal(
  choice: CompanionCliChoice | undefined,
  personaCommand: string,
  statuses: readonly CompanionCliStatus[],
): CompanionRefusal | null {
  if (!statuses.some((s) => s.installed)) {
    return { code: 'none_detected', message: `No supported AI CLI was found on this computer. Install ${SUPPORTED_NAMES}, sign in to it once, then press Re-detect. ${WHERE_TO_CHOOSE}` };
  }
  const adapter = choice ? findCliAdapter(choice.cli) : adapterForCommand(personaCommand);
  const status = adapter && statuses.find((s) => s.id === adapter.id);
  if (!adapter || !status) return null;
  if (!status.installed) {
    if (!choice && statuses.some(s => s.launchable)) return { code: 'not_installed',
      message: `Choose an installed companion brain before starting this persona. ${WHERE_TO_CHOOSE}` };
    return { code: 'not_installed', message: choice
      ? `Your companion brain is set to ${adapter.label}, but ${adapter.label} is no longer installed. ${WHERE_TO_CHOOSE}`
      : `This persona runs on ${adapter.label}, which is not installed. ${WHERE_TO_CHOOSE}` };
  }
  if (!status.launchable) {
    return { code: 'not_supported', message: `${adapter.label} is installed, but Nakama can't run a companion on it yet. ${WHERE_TO_CHOOSE}` };
  }
  return null;
}

/** The persona start gate: refuses only after one fresh re-detect agrees, so a slow version
 *  call at daemon start can never block a CLI that is really there. */
export function companionGate(detector: CompanionCliDetector, choice: () => CompanionCliChoice | undefined) {
  return async (persona: { cli: PersonaCli; brain?: ConversationAgentConfig }, fresh = false): Promise<string | null> => {
    const refuse = (statuses: readonly CompanionCliStatus[]) => companionRefusal(effectiveBrain(persona, choice()), persona.cli.command, statuses);
    if (fresh) {
      const statuses = await detector.refresh();
      const refusal = refuse(statuses);
      if (refusal) return refusal.message;
      // Explicit brains use the discovered conversation catalog; Settings choices use the picker registry.
      const inherited = !persona.brain && choice();
      if (inherited) {
        const validation = validateCompanionChoice(inherited, statuses);
        if (!validation.ok) return `${validation.reason}. Check Settings → Brain.`;
      }
      return null;
    }
    if (!refuse(await detector.current())) return null;
    return refuse(await detector.refresh())?.message ?? null;
  };
}

/** First run: nothing chosen yet and no CLI ever proven by the self-check. */
export function isFirstRun(settings: { companionCli?: CompanionCliChoice; cliProofs?: Record<string, string> }): boolean {
  return !settings.companionCli && Object.keys(settings.cliProofs ?? {}).length === 0;
}

// ── detection ────────────────────────────────────────────────────────────────

interface DetectDeps {
  /** One install only (tests, and a caller that already resolved the command). */
  resolve?: (command: string) => Promise<string | null>;
  /** Every install of a command on the search PATH, in order. */
  resolveAll?: (command: string) => Promise<string[]>;
  /** The install the user chose over the PATH-first one, per CLI. */
  preferred?: (id: CliAdapterId) => string | undefined;
  /** The chosen install if its file still exists (the same rule the launch follows). */
  retained?: (chosen: string | undefined) => Promise<string | null>;
  /** Re-read the user's shell PATH before the walk. */
  searchPath?: () => Promise<'shell' | 'daemon'>;
  /** Version call only, pinned to this selected PATH entry rather than resolving the name again. */
  probe?: (command: string, resolvedPath: string) => Promise<string | null>;
  /** The newest Codex that starts (installs.ts). Defaults to the finder, fed by `resolve`/`resolveAll` and `probe`
   *  when a caller injects those. */
  codex?: () => Promise<CodexInstall | null>;
  /** True when any of these home-relative files exists. */
  loginSeen?: (homeRelativePaths: readonly string[]) => Promise<boolean>;
}

async function homeFileExists(paths: readonly string[]): Promise<boolean> {
  const found = await Promise.all(paths.map((p) => access(join(homedir(), p)).then(() => true, () => false)));
  return found.includes(true);
}

const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Codex's one install: the finder's winner, shown with the version it reported, selected, never a list. */
function newestCodexOnly(deps: DetectDeps, resolveAll: (command: string) => Promise<string[]>, probe: NonNullable<DetectDeps['probe']>) {
  return deps.codex ?? (() => findNewestCodex({
    ...(deps.resolve || deps.resolveAll ? { candidates: () => resolveAll('codex') } : {}),
    ...(deps.probe ? { probe: (path: string) => probe('codex', path) } : {}),
  }));
}

export async function detectCompanionClis(deps: DetectDeps = {}): Promise<CompanionCliStatus[]> {
  const { probe = (_command, path) => readCliVersion(path), loginSeen = homeFileExists,
    resolve, resolveAll = resolve ? async (command) => [await resolve(command)].filter((p): p is string => p !== null) : resolveAllPaths,
    preferred, retained = retainedInstall } = deps;
  const newestCodex = newestCodexOnly(deps, resolveAll, probe);
  return Promise.all(CLI_ADAPTERS.map(async (a): Promise<CompanionCliStatus> => {
    if (a.id === 'codex') {
      const winner = await newestCodex().catch(() => null);
      return status(a, winner ? [{ path: winner.path, version: winner.version, selected: true }] : [], 0, loginSeen);
    }
    const onPath = await resolveAll(a.command).catch(() => []);
    const chosen = preferred?.(a.id);
    // The default is what the user's PATH runs first. A chosen install wins while its file exists,
    // even after its folder left PATH (path.ts retainedInstall: the launch follows the same rule),
    // so what is marked selected here is always what runs.
    const listed = chosen ? onPath.findIndex((path) => samePath(path, chosen)) : -1;
    const kept = chosen && listed < 0 ? await retained(chosen).catch(() => null) : null;
    const paths = kept ? [...onPath, kept] : onPath;
    const versions = await Promise.all(paths.map((path) => probe(a.command, path).catch(() => null)));
    const index = kept ? paths.length - 1 : Math.max(0, listed);
    const installs = paths.map((path, i) => ({ path, version: versions[i] ?? null, selected: i === index,
      ...(kept && i === index ? { onPath: false as const } : {}) }));
    return status(a, installs, index, loginSeen);
  }));
}

/** One CLI's status from its installs and the index of the one that runs. */
async function status(a: (typeof CLI_ADAPTERS)[number], installs: CompanionCliStatus['installs'], index: number,
  loginSeen: NonNullable<DetectDeps['loginSeen']>): Promise<CompanionCliStatus> {
  const resolvedPath = installs[index]?.path ?? null;
  const installed = resolvedPath !== null;
  const version = installs[index]?.version ?? null;
  const checkedAt = Date.now();
  const versionStatus = !installed ? 'not-found' : version === null ? 'unavailable' : 'known';
  logger.debug({ cli: a.id, installed, resolvedPath, version, checkedAt }, 'CLI installation self-check');
  const loggedIn = installed && a.loginMarkers.length > 0 && (await loginSeen(a.loginMarkers)) ? true : null;
  // Launchable = installed and an adapter exists for it (cli/providers). The version is shown, and compared
  // only to rank Codex copies (installs.ts), never to refuse one: whether the CLI works is the function check's question (cli/functionCheck).
  return {
    id: a.id, label: a.label, command: a.command, installed, resolvedPath, version, installs, loggedIn, checkedAt, versionStatus,
    launchable: installed && findProvider(a.id) !== undefined,
    models: [...a.model.options], efforts: [...(a.effort?.options ?? [])],
  };
}

/** Holds the latest detection; a refresh already running is shared, never doubled. */
export class CompanionCliDetector {
  private last: CompanionCliStatus[] | null = null;
  private running: Promise<CompanionCliStatus[]> | null = null;
  private lastAt: number | null = null;
  private source: 'shell' | 'daemon' | undefined;

  constructor(private readonly deps: DetectDeps = {}) {}

  get detectedAt(): number | null { return this.lastAt; }
  /** Where the search PATH of the latest detection came from. */
  get pathSource(): 'shell' | 'daemon' | undefined { return this.source; }

  refresh(): Promise<CompanionCliStatus[]> {
    this.running ??= (async () => {
      // The walk follows the user's shell PATH, read again on every detection.
      this.source = await this.deps.searchPath?.().catch(() => 'daemon' as const);
      return detectCompanionClis(this.deps);
    })().then((statuses) => {
      this.last = statuses;
      this.lastAt = Date.now();
      return statuses;
    }).finally(() => { this.running = null; });
    return this.running;
  }

  /** The latest detection, running the first one if none has finished yet. */
  current(): Promise<CompanionCliStatus[]> {
    return this.last ? Promise.resolve(this.last) : this.refresh();
  }
}
