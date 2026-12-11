/**
 * Claude's lockdown — the LOAD-BEARING chat-safety control for a Claude brain (s-chat-guardrails,
 * Layer 0). The input-hardening in stream/chat/promptGuard.ts reduces what reaches the CLI; THIS makes
 * the CLI unable to act on the machine even if something slips through: a chat-facing persona
 * CLI only ever needs to emit a text reply, so it gets NO tools.
 *
 * When safe mode is on, Nakama writes a locked-down `.claude/settings.json` into each CLI's
 * cwd DENYING every tool (bash/edit/write AND read — a prompt-injected reply must not be able
 * to exfiltrate local file contents into chat either). It is Nakama-managed (sentinel key), so
 * we update OUR file and never clobber a user-authored one.
 *
 * Each other brain owns its own lockdown in its adapter folder; the registry picks one per
 * command. The prompt + input-sanitization layers are the CLI-agnostic backstop that always applies.
 */
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../../../core/logger.js';
import type { HardenResult } from '../types.js';

const guardLog = logger.child({ component: 'cli-guard' });

/** Tools a chat co-host must never hold — it only writes text. Reads are denied too so a
 *  prompt-injected reply can't leak local files into chat. Each is a tool Claude 2.1.333 names
 *  (`ruleGrammar.ts`): REPL is none, so its rule matched nothing and is gone (the deny
 *  rules were checked against it, 2026-12-01); the `--tools=` allowlist of zero is what keeps every unnamed tool out. */
export const SAFE_MODE_DENY = [
  'Bash',
  'PowerShell',
  'Edit',
  'Write',
  'NotebookEdit',
  'Read',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'Task',
];

/** Marks the settings file as Nakama-managed → we may rewrite/remove OURS, never a user's. */
const SENTINEL = '_nakamaSafeMode';

/** No CLAUDE.md auto-loads into a locked-down CLI. Claude Code 2.1.300 already skips it under
 *  the Read deny; excluding it explicitly means the persona's instructions arrive exactly once,
 *  through PERSONA_INSTRUCTIONS_FLAG, whatever a later CLI does with that deny. */
const SAFE_MODE_CLAUDE_MD_EXCLUDES = ['**/CLAUDE.md'];

/** The channel the persona's instruction file takes into a locked-down claude CLI: the CLI
 *  reads the file itself at start, so the Read deny on the model's tools does not block it. */
export const PERSONA_INSTRUCTIONS_FLAG = '--append-system-prompt-file';

/** The locked-down settings object written when safe mode is on. */
export function safeModeSettings(): Record<string, unknown> {
  return {
    [SENTINEL]: true,
    permissions: { deny: SAFE_MODE_DENY, defaultMode: 'dontAsk' },
    claudeMdExcludes: SAFE_MODE_CLAUDE_MD_EXCLUDES,
  };
}

/**
 * Reconcile a CLI cwd's `.claude/settings.json` with the safe-mode setting. Idempotent; called
 * before every (re)spawn.
 *  - enabled  → write the lockdown, UNLESS a user-authored (non-managed) file already exists
 *               (then warn + leave it — we never clobber the user's config).
 *  - disabled → remove ONLY a Nakama-managed file (a user file is left untouched).
 * Never throws — the caller must refuse safe-mode startup unless locked is true.
 */
export async function ensureCliGuard(cwd: string, enabled: boolean): Promise<{ locked: boolean; reason?: string }> {
  const dir = join(cwd, '.claude');
  const file = join(dir, 'settings.json');
  try {
    const existing = await readJson(file);
    const managed = !!existing && typeof existing === 'object' && !Array.isArray(existing)
      && (existing as Record<string, unknown>)[SENTINEL] === true;
    if (enabled) {
      if (existing !== undefined && !managed) {
        const reason = 'user-authored .claude/settings.json present — lockdown not applied';
        guardLog.warn({ file }, reason);
        return { locked: false, reason };
      }
      await mkdir(dir, { recursive: true });
      // Exclusive creation preserves a user file that appeared after the read.
      await writeFile(file, JSON.stringify(safeModeSettings(), null, 2) + '\n', { flag: managed ? 'w' : 'wx' });
      guardLog.info({ cwd }, 'chat CLI safe mode: tools denied for this persona CLI');
      return { locked: true };
    } else if (managed) {
      await rm(file, { force: true });
      guardLog.info({ cwd }, 'chat CLI safe mode OFF — removed the Nakama tool-lockdown file');
    }
    return { locked: false, reason: 'safe mode is disabled' };
  } catch (err) {
    // JSON errors can contain user configuration text; expose only the error category.
    const category = (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.name : 'unknown error');
    const reason = `cannot apply .claude/settings.json lockdown (${category})`;
    guardLog.warn({ cwd }, reason);
    return { locked: false, reason };
  }
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err; // Unreadable or malformed user files must never be replaced.
  }
}

// ── Spawn-arg hardening (safe mode, claude CLIs) ────────────────────────────────────────
//
// The settings-file deny list covers BUILT-IN tools, but a `claude` session also inherits
// the user's ACCOUNT-LEVEL MCP servers (which can hold system-control or database-write
// tools). `--strict-mcp-config` makes the CLI ignore every MCP config except ones passed
// explicitly via --mcp-config — and we strip those too in safe mode, so a chat-facing CLI
// runs with NO MCP servers at all. We also strip permission-granting flags a persona
// config might carry (`--dangerously-skip-permissions` would defeat the whole lockdown).

const SAFE_MODE_ARGS = ['--tools=', '--setting-sources', 'project,local', '--permission-mode', 'dontAsk'];
/**
 * Every customization off: CLAUDE.md, skills, plugins, hooks, MCP servers, custom commands and agents, and the
 * Claude in Chrome integration. `--strict-mcp-config` and `--tools=` do not reach that last one: on Claude Code
 * 2.1.322, with the browser extension installed, the chat, data and analyst roles declared 22 to 23 tools without
 * this flag, 20 of them `claude-in-chrome` browser tools, and none with it (measured 2026-11-12, each role's own
 * record). The CLI calls it a troubleshooting switch, so nothing rests on it alone: each role's record is read and
 * a declared tool closes the CLI (`toolSurface.ts`). It leads the line, so every locked Claude starts the same way.
 */
const CLAUDE_NO_CUSTOMIZATIONS = '--safe-mode';
const CLAUDE_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

/** System-prompt flags a persona config may not supply under the lockdown: only Nakama names
 *  the prompt (a security rule). The manager removes these before adding the owned file;
 *  only PERSONA_INSTRUCTIONS_FLAG is admitted by the subsequent argument allowlist. */
const PERSONA_PROMPT_FLAGS = new Set(['--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file']);

/**
 * A locked-down claude CLI's args with its persona instructions handed over by flag (the CLI
 * reads the file itself, so the Read deny does not block it): any persona-supplied prompt flag
 * is dropped, and Nakama's leads, ahead of any `--` (literal input after it is kept as-is).
 * `instructionFile` null (missing file) adds nothing. Safe mode off: unchanged, since the CLI
 * then loads its own instruction file.
 */
export function claudeLockdownInstructions(args: readonly string[], instructionFile: string | null, safeModeOn: boolean): string[] {
  if (!safeModeOn) return [...args];
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') { kept.push(...args.slice(i)); break; }
    const [flag, inline] = [a.split('=')[0]!, a.includes('=')];
    if (!PERSONA_PROMPT_FLAGS.has(flag)) { kept.push(a); continue; }
    if (!inline && i + 1 < args.length && args[i + 1] !== '--') i++; // consume its value
  }
  return instructionFile ? [PERSONA_INSTRUCTIONS_FLAG, instructionFile, ...kept] : kept;
}

/**
 * Model and effort are the only persona preferences admitted. The manager first replaces
 * persona-supplied prompt options via claudeLockdownInstructions; its owned instruction file
 * is the sole additional value-taking option. All safety switches are rebuilt here. Unknown
 * flags, positional input and the entire `--` suffix are discarded. Safe mode off: unchanged.
 */
export function hardenClaudeArgs(args: readonly string[], safeModeOn: boolean): HardenResult {
  if (!safeModeOn) return { args: [...args], notes: [] };
  const notes: string[] = [];
  let model: string | undefined;
  let effort: string | undefined;
  let instructionFile: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') break;
    const eq = a.indexOf('=');
    const flag = eq < 0 ? a : a.slice(0, eq);
    if (!['--model', '--effort', PERSONA_INSTRUCTIONS_FLAG].includes(flag)) {
      if (/^--?[a-zA-Z][a-zA-Z-]*$/.test(flag)) {
        notes.push(`stripped ${flag} (not a persona preference)`);
      }
      continue;
    }
    if (eq < 0 && args[i + 1] === '--') break;
    const value = eq < 0 ? args[++i] : a.slice(eq + 1);
    if (!value) continue;
    if (flag === '--model' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(value)) model = value;
    if (flag === '--effort' && CLAUDE_EFFORTS.has(value)) effort = value;
    if (flag === PERSONA_INSTRUCTIONS_FLAG && !value.startsWith('-') && !/[\x00-\x1f\x7f]/.test(value)) instructionFile = value;
  }
  const out = [
    CLAUDE_NO_CUSTOMIZATIONS,
    ...(instructionFile ? [PERSONA_INSTRUCTIONS_FLAG, instructionFile] : []),
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
    '--strict-mcp-config', ...SAFE_MODE_ARGS,
  ];
  notes.push('added --strict-mcp-config (no account/project MCP servers in a chat-facing CLI)');
  notes.push('disabled built-in tools and user settings; permissions cannot prompt');
  notes.push('added --safe-mode (no customizations: no browser integration, plugins, hooks, skills or MCP servers)');
  return { args: out, notes };
}
