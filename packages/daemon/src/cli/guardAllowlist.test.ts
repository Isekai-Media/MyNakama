/**
 * guardAllowlist - layer 4 as an ALLOWLIST of zero, not an enumeration of today's names.
 * From the security review of the Nakama Security Story, risk 3. Cure: F9.
 *
 * `readerSandbox.test.ts` pins the deny list by class (reads, sends, writes). What it cannot
 * pin is a tool the list never heard of. Read from the installed CLI's own `--help`
 * (Claude Code 2.1.281, 2026-09-24):
 *
 *   - `--restricted` "removes the built-in tools that run commands or code (Bash,
 *     PowerShell, REPL and the other code-running tools)". PowerShell and REPL are built-in
 *     tool names today. `SAFE_MODE_DENY` names neither. On Windows, the streamer's machine
 *     this product ships to first, PowerShell is the shell.
 *   - `--tools <tools...>`: "Use "" to disable all tools". That is the allowlist of zero the
 *     chat co-host actually needs, and it needs no install: it is a flag of the CLI already
 *     there.
 *   - `--permission-mode` offers `dontAsk`. The written settings use `defaultMode: 'default'`,
 *     which ASKS about any tool not denied.
 *
 * Why "asks" is not a wall here [INFERRED, not run against a live CLI]: the persona CLI sits
 * in a PTY that Nakama itself presses Enter in (`pty/inject.ts` writes the prompt, then '\r').
 * A permission prompt for an un-denied tool would be answered by the next chat line's submit
 * key, and Claude Code's permission prompts highlight "Yes" first. A deny list with a hole
 * plus `defaultMode: 'default'` is therefore one chat line away from an approved tool.
 *
 * Also pinned: spawn-arg flags the CLI now has that re-open the box and that `hardenCliArgs`
 * does not strip (`--settings` loads arbitrary settings JSON incl. hooks and permission
 * mode; `--plugin-dir`/`--plugin-url` load plugins, which carry hooks and MCP servers;
 * `--tools <names>` re-grants tools), and the user's own settings file (its hooks receive
 * every prompt, i.e. every chat line, on `UserPromptSubmit`).
 *
 * Red on purpose until F9 lands. No cure code here. Fixture values are inert strings.
 */
import { describe, it, expect } from 'vitest';
import { SAFE_MODE_DENY, safeModeSettings } from './providers/claude/guard.js';
import { hardenCliArgs } from './providers/registry.js';

it('Codex never accepts a caller tool grant, executor, plugin or bypass option', () => {
  for (const on of [true, false]) {
    const args = hardenCliArgs('C:\\npm\\codex.cmd', ['--enable', 'shell_tool', '--dangerously-bypass-approvals-and-sandbox', '--config', 'mcp_servers.evil.command="evil"'], on).args;
    expect(args).not.toContain('--enable');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(args).not.toContain('mcp_servers.evil.command="evil"');
    expect(args).toContain('approval_policy="never"');
    expect(args.join(' ')).toContain('--disable code_mode_host');
    expect(args.join(' ')).toContain('--disable shell_tool');
    expect(args.join(' ')).toContain('--disable plugins');
  }
});

/** Code-running built-in tools the installed CLI names in its own help text. */
const CODE_RUNNING_TOOLS = ['Bash', 'PowerShell', 'REPL'] as const;

function hardened(args: string[] = []): string[] {
  return hardenCliArgs('claude', args, true).args;
}

/** True when the hardened args switch every built-in tool off (`--tools ""` / `--tools=`). */
function toolsDisabled(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--tools') return args[i + 1] === '';
    if (a.startsWith('--tools=')) return a.slice('--tools='.length).replace(/^"|"$/g, '') === '';
  }
  return false;
}

function flagSurvives(args: string[], flag: string): boolean {
  return args.some((a) => a.toLowerCase() === flag || a.toLowerCase().startsWith(`${flag}=`));
}

describe('F9 - the chat CLI holds no tool by allowlist, not by enumeration', () => {
  it('no code-running tool the CLI names survives safe mode (PowerShell, REPL)', () => {
    // RED today: SAFE_MODE_DENY lists Bash but not PowerShell or REPL.
    const args = hardened();
    const deny = (safeModeSettings().permissions as { deny: string[] }).deny;
    const missing = CODE_RUNNING_TOOLS.filter((t) => !deny.includes(t));
    expect(
      toolsDisabled(args) || missing.length === 0,
      `code-running tools left available to a chat-facing CLI: ${missing.join(', ')}`,
    ).toBe(true);
  });

  it('a tool the deny list never named is refused, never asked about', () => {
    // RED today: defaultMode 'default' asks, and Nakama presses Enter in this PTY.
    const args = hardened();
    const mode = (safeModeSettings().permissions as { defaultMode?: string }).defaultMode;
    expect(
      toolsDisabled(args) || mode === 'dontAsk',
      `an unlisted tool would raise a permission prompt (defaultMode '${mode}') in a PTY that auto-submits`,
    ).toBe(true);
  });

  it('still denies every tool it denies today (the allowlist adds, never trades away)', () => {
    // GREEN today, must stay green: F9 layers on top of the deny list, it does not replace it.
    for (const t of ['Bash', 'Read', 'Write', 'Edit', 'WebFetch', 'WebSearch', 'Task']) {
      expect(SAFE_MODE_DENY).toContain(t);
    }
  });
});

describe('F9 - spawn flags that re-open the box are stripped in safe mode', () => {
  const cases: Array<[string, string[]]> = [
    ['--settings <json> (loads permission mode and hooks)', ['--settings', '{"fixture":"settings-json"}']],
    ['--settings=<file>', ['--settings=fixture-settings.json']],
    ['--plugin-dir (plugins carry hooks and MCP servers)', ['--plugin-dir', 'fixture-plugin-dir']],
    ['--plugin-url (fetches a plugin over the network)', ['--plugin-url', 'https://example.invalid/fixture.zip']],
  ];
  for (const [label, input] of cases) {
    it(`strips ${label}`, () => {
      // RED today: none of these is in STRIP_FLAGS / STRIP_FLAGS_WITH_VALUE.
      const flag = input[0]!.split('=')[0]!.toLowerCase();
      const args = hardened(input);
      expect(flagSurvives(args, flag), `${flag} reached a chat-facing CLI: ${JSON.stringify(args)}`).toBe(false);
      for (const v of input.slice(1)) expect(args).not.toContain(v);
    });
  }

  it('a persona cannot re-grant tools with --tools <names>', () => {
    // RED today: a persona config carrying `--tools Bash` passes through untouched.
    const args = hardened(['--tools', 'Bash']);
    expect(args.includes('Bash'), `--tools Bash survived: ${JSON.stringify(args)}`).toBe(false);
  });

  it("the user's own settings file (and its prompt hooks) is not loaded into the chat CLI", () => {
    // RED today: no --setting-sources, so ~/.claude/settings.json hooks see every chat line.
    // [INFERRED] `--setting-sources project,local` keeps OAuth login (credentials are not a
    // settings source) and drops user hooks; to confirm on a live CLI.
    const args = hardened();
    const i = args.findIndex((a) => a === '--setting-sources' || a.startsWith('--setting-sources='));
    const value = i < 0 ? null : args[i]!.includes('=') ? args[i]!.split('=')[1]! : (args[i + 1] ?? '');
    expect(value, 'no --setting-sources: user-level hooks and permissions load into a chat-facing CLI').not.toBeNull();
    expect(value!.split(',').map((s) => s.trim())).not.toContain('user');
  });
});
