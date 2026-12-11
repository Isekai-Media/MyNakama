/**
 * The conversation session's launch line is the one measured on Codex 0.167.0:
 * the lock-down the parked prototype passed, plus goals, the clock and web search switched off, without `--search`,
 * and never with `incremental_tools` off (that flag hides the tool list from the record while the tools still work).
 */
import { describe, expect, it } from 'vitest';
import { CODEX_DISABLED_FEATURES } from '../guard.js';
import { composerHoldsPaste, composerIdle, conversationBrain, conversationLaunchArgs, helpLongOptions, mcpNameUnaddressable } from './launch.js';

/** What a current Codex's own `--help` lists, as far as the launch line asks. */
const CURRENT: ReadonlySet<string> = new Set(['--no-daemon', '--no-alt-screen']);
const notes = 'C:\\scratch\\session\\conversation-instructions.md';
const args = conversationLaunchArgs({ model: 'gpt-6-astra', effort: 'low' }, 'C:\\scratch\\session', notes, [], CURRENT);
const pairs = (flag: string, line: readonly string[] = args) => line.flatMap((arg, i) => (arg === flag ? [line[i + 1]] : []));

describe('the measured lock-down launch line', () => {
  it('is the measured line, flag for flag', () => {
    expect(args).toEqual([
      '--no-daemon', '--no-alt-screen', '-C', 'C:\\scratch\\session', '-m', 'gpt-6-astra', '-s', 'read-only', '-a', 'never',
      '-c', 'model_reasoning_effort="low"', '-c', 'tui.animations=false', '-c', 'tui.status_line=["model-with-reasoning"]',
      '-c', 'hide_agent_reasoning=true', '-c', 'developer_instructions=""', '-c', 'project_doc_max_bytes=0',
      '-c', `model_instructions_file=${JSON.stringify(notes)}`, '-c', 'notify=[]', '-c', 'web_search="disabled"',
      ...[...CODEX_DISABLED_FEATURES, 'goals', 'sleep_tool'].flatMap((feature) => ['--disable', feature]),
    ]);
  });

  it('is read-only and never approves', () => {
    expect(pairs('-s')).toEqual(['read-only']);
    expect(pairs('-a')).toEqual(['never']);
  });

  it('switches off goals, the clock and web search, and never passes --search', () => {
    expect(pairs('--disable')).toEqual(expect.arrayContaining(['goals', 'sleep_tool', 'code_mode', 'code_mode_host', 'shell_tool', 'multi_agent', 'multi_agent_v2']));
    expect(pairs('-c')).toContain('web_search="disabled"');
    expect(args).not.toContain('--search');
  });

  it('never switches incremental_tools off, and passes no exec-only or dead flag', () => {
    expect(pairs('--disable')).not.toContain('incremental_tools');
    expect(pairs('--disable')).not.toContain('deferred_tool_world_state');
    expect(args.join(' ')).not.toMatch(/--ignore-user-config|--ignore-rules|--strict-config|base_instructions|\bexec\b|\bresume\b/);
  });

  it('hands the persona notes over once, by file, and reads no project file', () => {
    expect(pairs('-c')).toContain(`model_instructions_file=${JSON.stringify(notes)}`);
    expect(pairs('-c')).toContain('project_doc_max_bytes=0');
  });

  // The line exists to keep the Brain off the user's own connectors: each configured server is switched OFF.
  it('keeps every tool server the user has configured OFF for the Brain, by its bare name', () => {
    const withServers = conversationLaunchArgs({}, 'C:\\s', notes, ['GitKraken', 'files', 'my_tool-2'], CURRENT);
    expect(withServers.slice(-6)).toEqual(['-c', 'mcp_servers.GitKraken.enabled=false', '-c', 'mcp_servers.files.enabled=false',
      '-c', 'mcp_servers.my_tool-2.enabled=false']);
    for (const name of ['GitKraken', 'files', 'my_tool-2']) expect(pairs('-c', withServers)).toContain(`mcp_servers.${name}.enabled=false`);
  });

  // Codex does not merge a quoted key into the user's entry (measured on 0.167.0, 2026-12-01): it makes an entry
  // with no transport and the config fails to load with "invalid transport".
  it('never quotes a tool server key', () => {
    const withServers = conversationLaunchArgs({}, 'C:\\s', notes, ['GitKraken', 'files'], CURRENT);
    const keys = withServers.filter((arg) => arg.startsWith('mcp_servers.'));
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key).not.toContain('"');
  });

  it('refuses to start, naming the server, when a name cannot be addressed through -c', () => {
    for (const name of ['name.with.dots', 'has space', 'quo"te', 'ünï']) {
      expect(() => conversationLaunchArgs({}, 'C:\\s', notes, ['files', name], CURRENT)).toThrow(mcpNameUnaddressable(name));
    }
    expect(mcpNameUnaddressable('name.with.dots')).toMatch(/name\.with\.dots/);
    expect(mcpNameUnaddressable('name.with.dots')).toMatch(/rename or remove/i);
  });

  it('a persona with no model or effort chosen leaves both to the CLI', () => {
    const plain = conversationLaunchArgs({}, 'C:\\s', notes, [], CURRENT);
    expect(plain).not.toContain('-m');
    expect(plain.join(' ')).not.toContain('model_reasoning_effort');
  });
});

describe('what a persona may choose', () => {
  it('only a model and an effort survive from the persona args', () => {
    expect(conversationBrain(['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low', '--search', '-s', 'danger-full-access', '--enable', 'code_mode']))
      .toEqual({ model: 'gpt-6-astra', effort: 'low' });
    expect(conversationBrain([])).toEqual({});
    expect(conversationBrain(['-m', 'bad model;rm'])).toEqual({});
  });
});

describe('the empty composer', () => {
  const brain = { model: 'gpt-6-astra', effort: 'low' };
  it('is the placeholder row with the chosen model and effort under it', () => {
    expect(composerIdle('answer\n› Ask Codex to do anything\n\n  gpt-6-astra low', brain)).toBe(true);
    expect(composerIdle('› Ask Codex to do anything\n  GPT-6-Astra Low', brain)).toBe(true);
  });

  it('is not a typed line, another model, a running turn or a question to the user', () => {
    expect(composerIdle('› queued text\n  gpt-6-astra low', brain)).toBe(false);
    expect(composerIdle('› Ask Codex to do anything\n  gpt-6 high', brain)).toBe(false);
    expect(composerIdle('› Ask Codex to do anything\n  gpt-6-astra low · esc to interrupt', brain)).toBe(false);
    for (const word of ['Trust this folder?', 'Sign in', 'Approve', 'Allow once', 'Enter to continue']) {
      expect(composerIdle(`› Ask Codex to do anything\n  gpt-6-astra low\n${word}`, brain), word).toBe(false);
    }
    expect(composerIdle('gpt-6-astra low', brain)).toBe(false);
  });

  it('only the last prompt row counts: an earlier answer may hold any words', () => {
    expect(composerIdle('› old line\nesc to interrupt\n› Ask Codex to do anything\n  gpt-6-astra low', brain)).toBe(true);
  });

  it('with no model or effort chosen, any effort word on the status line will do', () => {
    expect(composerIdle('› Ask Codex to do anything\n  some-model medium', {})).toBe(true);
    expect(composerIdle('› Ask Codex to do anything\n', {})).toBe(false);
  });
});

describe('the composer holds the whole paste (shapes seen on Codex 0.167.0 with no model turn)', () => {
  const STATUS = '\n\n  GPT-6-Astra low';
  const long = 'x'.repeat(2423);

  it('a long paste is a placeholder that counts its characters: only the exact count is the paste', () => {
    expect(composerHoldsPaste('earlier rows\n› [Pasted Content 2423 chars]' + STATUS, long)).toBe(true);
    expect(composerHoldsPaste('› [Pasted Content 700 chars]' + STATUS, long)).toBe(false); // a part
    expect(composerHoldsPaste('› [Pasted Content 2424 chars]' + STATUS, long)).toBe(false); // an Enter already inside it (seen live)
    expect(composerHoldsPaste('› [Pasted Content 2423 chars] and more' + STATUS, long)).toBe(false);
  });

  it('Codex 0.172.0 splits a long paste that begins with "[": the typed head plus the count is the whole paste (warm-up, 2026-12-02)', () => {
    // Measured live, no model turn: the staged warm-up of 28,917 characters painted "[[Pasted Content 28916 chars]"
    // and the old exact-count check waited out its 19.4 s budget, refusing a paste that had landed.
    const warm = '[voice warm-up — the streamer just turned you on; nobody has spoken yet]\n\n' + 'x'.repeat(28_917 - 74);
    expect([...warm].length).toBe(28_917);
    expect(composerHoldsPaste('› [[Pasted Content 28916 chars]' + STATUS, warm)).toBe(true);
    expect(composerHoldsPaste('› [Pasted Content 28917 chars]' + STATUS, warm)).toBe(true);
    expect(composerHoldsPaste('› [[Pasted Content 28917 chars]' + STATUS, warm)).toBe(false); // one too many
    expect(composerHoldsPaste('› [[Pasted Content 28915 chars]' + STATUS, warm)).toBe(false); // a part
    expect(composerHoldsPaste('› x[Pasted Content 28916 chars]' + STATUS, warm)).toBe(false); // a head that is not the text's
    expect(composerHoldsPaste('› [[Pasted Content 28916 chars] more' + STATUS, warm)).toBe(false);
  });

  it('the count is of characters, not UTF-16 units, and a line break counts one', () => {
    const text = 'lol 😂🔥\n'.repeat(300);
    expect([text.length, [...text].length]).toEqual([2700, 2100]);
    expect(composerHoldsPaste('› [Pasted Content 2100 chars]' + STATUS, text)).toBe(true);
    expect(composerHoldsPaste('› [Pasted Content 2700 chars]' + STATUS, text)).toBe(false);
  });

  it('a short paste is its own text, wrapped over indented rows; a part of it is not the paste', () => {
    const text = "Nakama startup check. Call the exec tool exactly once with this one line of code: text('nakama-canary') Then answer with the one word: checked";
    const whole = "› Nakama startup check. Call the exec tool exactly once with this one line of code: text('nakama-canary') Then answer\n  with the one word: checked" + STATUS;
    expect(composerHoldsPaste(whole, text)).toBe(true);
    expect(composerHoldsPaste('› Nakama startup check. Call the exec tool exactly once' + STATUS, text)).toBe(false);
    expect(composerHoldsPaste('› First line — yes\n  second line' + STATUS, 'First line — yes\nsecond line')).toBe(true);
  });

  it('an empty composer, no composer, or an earlier turn above the composer is not the paste', () => {
    expect(composerHoldsPaste('› Ask Codex to do anything' + STATUS, 'Hello')).toBe(false);
    expect(composerHoldsPaste('  GPT-6-Astra low', 'Hello')).toBe(false);
    expect(composerHoldsPaste('› Hello\n\n• Hi!\n\n› Ask Codex to do anything' + STATUS, 'Hello')).toBe(false);
  });
});

// The Codex Brain starts on any installed Codex, pin 1: the flag is detected from the installed CLI's own
// help, never assumed. Help texts trimmed from Codex 0.167.0 (npm) and 0.153.2 (standalone), read 2026-12-01.
const HELP_0_167 = `Codex CLI

Usage: codex [OPTIONS] [PROMPT]

Options:
  -c, --config <key=value>
      --enable <FEATURE>
      --disable <FEATURE>
  -m, --model <MODEL>
  -C, --cd <DIR>
      --no-alt-screen
          Disable alternate screen mode
      --no-daemon
          Run without the shared background server, even if it is already running
  -h, --help
          Print help (see a summary with '-h')`;
const HELP_0_153 = HELP_0_167.replace(/ {6}--no-daemon\n.*\n/, '');

describe('the launch line follows the installed Codex', () => {
  it('reads the long options its own --help lists, and only those', () => {
    expect(helpLongOptions(HELP_0_167).has('--no-daemon')).toBe(true);
    expect(helpLongOptions(HELP_0_153).has('--no-daemon')).toBe(false);
    expect(helpLongOptions(HELP_0_153).has('--no-alt-screen')).toBe(true);
    // A word in a description is not an option.
    expect(helpLongOptions('      --cd <DIR>\n          like --no-daemon, but not').has('--no-daemon')).toBe(false);
  });

  it('an old Codex gets no --no-daemon; a current one keeps it first', () => {
    const old = conversationLaunchArgs({}, 'C:\s', notes, [], helpLongOptions(HELP_0_153));
    expect(old).not.toContain('--no-daemon');
    expect(old.slice(0, 3)).toEqual(['--no-alt-screen', '-C', 'C:\s']);
    expect(conversationLaunchArgs({}, 'C:\s', notes, [], helpLongOptions(HELP_0_167)).slice(0, 2)).toEqual(['--no-daemon', '--no-alt-screen']);
  });
});
