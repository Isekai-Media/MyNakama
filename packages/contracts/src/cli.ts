/**
 * The AI command-line tools a companion can run on: which are supported, which are installed, and the brain a
 * persona is set to.
 */
export type CliAdapterId = 'claude' | 'codex' | 'grok' | 'gemini';
export interface CliOption {
  id: string;
  label: string;
}
/** A launch flag: emitted as `flag valuePrefix+value`; `aliases` are stripped from persona args too. */
export interface CliFlag {
  flag: string;
  aliases?: readonly string[];
  /** For key=value style flags (codex `-c model_reasoning_effort=high`). */
  valuePrefix?: string;
}
export interface CliAdapter {
  id: CliAdapterId;
  label: string;
  command: string;
  /** Curated model ids the CLI accepts; "CLI default" (no flag) is always offered too. */
  model: CliFlag & { options: readonly CliOption[] };
  /** null = this CLI has no effort control. */
  effort: (CliFlag & { options: readonly CliOption[] }) | null;
  /** Files under the user's home that only exist after a local login. Empty = can't tell. */
  loginMarkers: readonly string[];
  /** Model per agent tier (agents/roles.ts): `small` is this CLI's own cheap model. Absent = the
   *  user's chosen model serves every tier (no guessed ids). */
  tiers?: { small?: string };
}
const opt = (id: string, label = id): CliOption => ({ id, label });
export const CLI_ADAPTERS: readonly CliAdapter[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    model: {
      flag: '--model',
      options: [opt('opus', 'Opus (latest)'), opt('sonnet', 'Sonnet (latest), cheaper'), opt('haiku', 'Haiku (latest), cheapest'), opt('fable', 'Fable (latest)')],
    },
    effort: { flag: '--effort', options: ['low', 'medium', 'high', 'xhigh', 'max'].map((e) => opt(e)) },
    loginMarkers: ['.claude/.credentials.json'],
    tiers: { small: 'haiku' },
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    command: 'codex',
    model: { flag: '-m', aliases: ['--model'], options: [opt('gpt-5.6-luna', 'Light (GPT-5.6 Luna)'), opt('gpt-6-astra', 'Quality (GPT-6 Astra)')] },
    effort: { flag: '-c', aliases: ['--config'], valuePrefix: 'model_reasoning_effort=', options: ['low', 'medium', 'high', 'xhigh'].map((e) => opt(e)) },
    loginMarkers: ['.codex/auth.json'],
    tiers: { small: 'gpt-5.6-luna' },
  },
  {
    id: 'grok',
    label: 'Grok CLI',
    command: 'grok',
    model: { flag: '-m', aliases: ['--model'], options: [opt('grok-4.7-build-fast', 'Light (Grok 4.7 Build Fast)'), opt('grok-4.7', 'Quality (Grok 4.7)')] },
    effort: { flag: '--reasoning-effort', aliases: ['--effort'], options: ['low', 'medium', 'high', 'xhigh'].map((e) => opt(e)) },
    loginMarkers: ['.grok/auth.json'],
    tiers: { small: 'grok-4.7-build-fast' },
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    command: 'gemini',
    model: { flag: '-m', aliases: ['--model'], options: [] },
    effort: null,
    loginMarkers: ['.gemini/oauth_creds.json'],
  },
];
export function findCliAdapter(id: unknown): CliAdapter | undefined {
  return CLI_ADAPTERS.find((a) => a.id === id);
}
/** The adapter a persona command names: `claude`, `C:\…\claude.exe` and `codex.cmd` all count. */
export function adapterForCommand(command: string): CliAdapter | undefined {
  const base = command.trim().split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  return CLI_ADAPTERS.find((a) => a.command === base);
}

export interface CanaryStatus {
  /** The brain the session runs on, by name ("Grok CLI"); null with no session or an unmanaged command. */
  brain: string | null;
  held: boolean;
  version: string | null;
  provenVersion: string | null;
  result: 'untested' | 'running' | 'passed' | 'failed';
  detail: string;
}

export interface CompanionCliChoice {
  cli: CliAdapterId;
  /** null = the CLI's own default model. */
  model: string | null;
  /** null = the CLI's own default effort. */
  effort: string | null;
}
export interface CompanionCliStatus {
  id: CliAdapterId;
  label: string;
  command: string;
  installed: boolean;
  /** The install in use. Codex: the copy with the highest version on this computer, never chosen by the user.
   *  Every other CLI: the one the user chose, else the first on the user's PATH. */
  resolvedPath?: string | null;
  /** That install's version, as it printed it. Compared only for Codex, to find the newest copy. */
  version: string | null;
  /** Codex: the one copy in use. Every other CLI: every install found on the user's PATH, in PATH order. */
  installs: CliInstall[];
  checkedAt?: number;
  versionStatus?: 'known' | 'unavailable' | 'not-found';
  /** true when a local login trace was found; null = can't tell locally (never a guess of false). */
  loggedIn: boolean | null;
  /** Installed AND Nakama has an adapter for it. Never a statement about its version. */
  launchable: boolean;
  unavailableReason?: string;
  models: CliOption[];
  efforts: CliOption[];
}
/** One install of a CLI on the user's PATH. */
interface CliInstall {
  /** The PATH entry a shell would run, including a Windows shim when present. */
  path: string;
  version: string | null;
  /** True for the one install Nakama runs. */
  selected: boolean;
  /** false = the user chose this install and its folder has since left PATH; it still runs. */
  onPath?: false;
}
/** Why the companion cannot start, in plain words for the user. */
export interface CompanionRefusal {
  code: 'none_detected' | 'not_supported' | 'not_installed';
  message: string;
}
/** What a saved choice did to the running brain: no restart, the companion re-checked. */
export interface BrainSwap {
  /** Personas now running on the chosen CLI. */
  relaunched: string[];
  /** Personas that could not start on it, and why in plain words. */
  refused: Array<{ id: string; message: string }>;
  /** The companion persona whose self-check started; null when none could run. */
  checking: string | null;
}
/** GET/POST/PUT /api/cli/companion response. */
export interface CompanionCliSnapshot {
  /** PUT only: the live swap onto the saved choice (absent when the daemon runs no personas). */
  swap?: BrainSwap;
  choice: CompanionCliChoice | null;
  /** First run: no choice saved and no CLI ever proven. The panel shows the onboarding step. */
  firstRun: boolean;
  /** Why the companion cannot start with the current choice; null = it can. */
  refusal: CompanionRefusal | null;
  /** The command and flags the choice puts on the next persona session (before the persona's own args). */
  launch: { command: string; args: string[] } | null;
  clis: CompanionCliStatus[];
  detectedAt: number | null;
  /** Where the search PATH came from: the user's shell, or the daemon's own when no shell answered. */
  pathSource?: 'shell' | 'daemon';
}

/**
 * Shared persona-editor / conversation-CLI contract. No runtime imports.
 * The daemon owns discovery and validation; the editor never hard-codes models.
 * Codex is the initial implementation. Reserved provider ids are not availability.
 */
type ConversationProviderId = 'codex' | 'claude' | 'grok' | 'gemini';
/** Public installation result. Resolution succeeds independently of --version. */
export interface CliInstallationCheck {
  id: ConversationProviderId;
  installed: boolean;
  /** Selected PATH entry, shown so a customer can identify a conflicting install. */
  resolvedPath?: string | null;
  /** Full version identity, or null when the installed command cannot report it. */
  version: string | null;
  /** Unix milliseconds at completion of this CLI's probe. */
  checkedAt: number;
  versionStatus: 'known' | 'unavailable' | 'not-found';
  /** Installation alone never promises a supported conversation adapter. */
  launchable: boolean;
  /** User-facing reason with selected path/version, but no raw process errors. */
  unavailableReason?: string;
}
/**
 * Installation projection of existing GET/POST /api/cli/companion responses.
 * Keep their other fields unchanged. GET reads the startup/cached check; POST
 * rechecks all four commands and returns the completed snapshot. Concurrent
 * refreshes share one run. This probe never submits a prompt or proves delivery.
 */
export interface CliInstallationSnapshot {
  clis: CliInstallationCheck[];
  detectedAt: number;
}
/** Stored at PersonaConfig.brain; selects the main and role CLIs for this persona. */
export interface ConversationAgentConfig {
  provider: ConversationProviderId;
  model: string;
  effort: string;
}
/** The launched session, independent of a stored command edit awaiting restart. */
export interface PersonaBrainRuntime {
  held?: boolean;
  detail?: string;
  command: string;
  label: string;
  transport: 'exec' | 'pty';
  args: string[];
  /** The brain's voice CLI (its conversation role) runs in one real terminal of its own, of this size: the page
   *  shows that terminal, at that size, and only looks. Absent: the voice CLI is shown as the chat CLI is. */
  voiceTerminal?: { cols: number; rows: number };
}
/** Discovered model-dependent options, restricted to the installed provider's launch path. */
export interface ConversationAgentModel {
  model: string;
  displayName: string;
  defaultReasoningEffort: string;
  supportedReasoningEfforts: Array<{ reasoningEffort: string }>;
}
export interface ConversationAgentProvider {
  id: ConversationProviderId;
  label: string;
  available: boolean;
  /** Discovery failure is visible; never replace a saved selection silently. */
  unavailableReason?: string;
  models: ConversationAgentModel[];
}
/** GET /api/cli/conversation. A missing cache is an explicit unavailable result. */
export interface ConversationAgentCatalog {
  providers: ConversationAgentProvider[];
  /** Default for an older persona without brain; null if unavailable. */
  defaultConfig: ConversationAgentConfig | null;
}
/**
 * Included in POST /api/personas and PUT /api/personas/:id.
 * Omitted on update means preserve the saved selection. A complete selection is
 * validated against the provider's discovered models and that model's efforts.
 * Old files may omit it; the daemon resolves the catalog default at launch.
 */
export interface ConversationAgentFields {
  brain?: ConversationAgentConfig;
}
/**
 * Added to the existing PUT response. The daemon owns the restart, including
 * awaited old-process exit. The editor must not issue a second restart request.
 * A busy/unresolved native turn refuses the change before persisting it.
 */
export interface ConversationAgentSaveResult {
  conversationRestarted: boolean;
}

export interface CliDetectResult {
  command: string;
  available: boolean;
  /** Resolved absolute path if available. */
  path: string | null;
}

interface ShownBrain {
  choice: CompanionCliChoice;
  /** `settings`: saved in Settings › Brain. `own-cli`: nothing saved there, the persona's own command. */
  source: 'settings' | 'own-cli';
}
/** The value a launch flag carries in a persona's args; null when the flag is absent. */
function flagValue(args: readonly string[], spec: CliFlag): string | null {
  const names = [spec.flag, ...(spec.aliases ?? [])];
  const prefix = spec.valuePrefix ?? '';
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const arg = args[i]!;
    const eq = arg.startsWith('-') ? arg.indexOf('=') : -1;
    const name = eq > 0 && names.includes(arg.slice(0, eq)) ? arg.slice(0, eq) : arg;
    if (!names.includes(name)) continue;
    const value = name === arg ? args[i + 1] : arg.slice(eq + 1);
    if (value?.startsWith(prefix) && value.length > prefix.length) return value.slice(prefix.length);
  }
  return null;
}
/** What a persona's own CLI command chooses: its CLI, and the model and effort its args name. */
export function ownCliChoice(cli: { command: string; args: readonly string[] }): CompanionCliChoice | undefined {
  const adapter = adapterForCommand(cli.command);
  if (!adapter) return undefined;
  return { cli: adapter.id, model: flagValue(cli.args, adapter.model), effort: adapter.effort ? flagValue(cli.args, adapter.effort) : null };
}
export function shownBrain(saved: CompanionCliChoice | null | undefined, cli: { command: string; args: readonly string[] } | undefined): ShownBrain | undefined {
  if (saved) return { choice: saved, source: 'settings' };
  const own = cli && ownCliChoice(cli);
  return own ? { choice: own, source: 'own-cli' } : undefined;
}
/**
 * The brain a persona runs, for display anywhere it is named (the Personas page among them): its own saved
 * brain first, else what "Use Settings brain" resolves to. The launch's precedence
 * (`effectiveBrain` in companion.ts), kept here because the panel cannot import that module.
 */
export function personaBrain(
  persona: { brain?: ConversationAgentConfig; cli?: { command: string; args: readonly string[] } },
  saved: CompanionCliChoice | null | undefined,
): CompanionCliChoice | undefined {
  const own = persona.brain;
  return own ? { cli: own.provider, model: own.model, effort: own.effort } : shownBrain(saved, persona.cli)?.choice;
}

export type ModelTier = 'none' | 'default' | 'small';

/**
 * The only keys a user may press into a Brain's CLI, and only while it asks a question at start (three
 * buttons, never a raw key, nothing typed for the user). The page sends one by its name; the
 * daemon's pty route takes nothing else, and only while its own state says the question is on screen.
 */
export const QUESTION_KEYS = { up: '\x1b[A', down: '\x1b[B', enter: '\r' } as const;
export type QuestionKey = keyof typeof QUESTION_KEYS;
const QUESTION_KEY_BYTES: ReadonlySet<string> = new Set(Object.values(QUESTION_KEYS));
/** These bytes are exactly one of the three keys. */
export function isQuestionKey(data: unknown): data is string {
  return typeof data === 'string' && QUESTION_KEY_BYTES.has(data);
}

/** A question a CLI shows at start that only the user may answer: its kind and the words the user is shown. */
export interface StartQuestion { kind: string; words: string }
/** The runtime detail of a CLI that asks the user a question. */
export function questionDetail(question: StartQuestion): string {
  return `blocked: ${question.kind}. ${question.words}`;
}
