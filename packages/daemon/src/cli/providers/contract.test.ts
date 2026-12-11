/**
 * The brain provider contract, run against every CLI Nakama can think with (Claude, Codex, Grok).
 * One table of per-CLI facts; every assertion below is the SAME for all three, so a fourth CLI
 * joins by adding a row and an adapter, and nothing above the interface learns its name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CliAdapterId } from '../adapters.js';
import { healthyCodexTurn } from '../../testSupport/codexRecordDouble.js';

const mock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: mock.spawn,
}));

const { BRAIN_PROVIDERS, findProvider, providerFor } = await import('./registry.js');
const { detectCompanionClis, companionRefusal } = await import('../companion.js');
const { tierModel } = await import('../tiers.js');

/** What a CLI's own non-interactive output looks like, so the shared transport can be driven. */
interface TurnFixture {
  success: (text: string) => string[];
  /** The CLI releases an answer only on its own record of the turn: what a healthy one prints first, with the
   *  record it would have written for a turn that ran in `cwd`, under the scratch home. */
  record?: (home: string, cwd: string, reply: string) => string;
  authFailure: { stdout: string[]; stderr: string; code: number };
  /** A frame offering the companion a tool: the transport must refuse the turn. */
  toolOffer?: string[];
}

interface Row {
  id: CliAdapterId;
  /** Grant flags from this CLI's own vocabulary that a persona config may carry. */
  hostile: string[];
  /** Tokens that must never survive hardening. */
  grants: string[];
  /** Tokens the locked-down launch always carries. */
  lockdown: string[];
  model: string;
  turn?: TurnFixture;
}

const ROWS: Row[] = [
  {
    id: 'claude',
    hostile: ['--dangerously-skip-permissions', '--allowedTools', 'Bash', '--mcp-config', 'evil.json', '--permission-mode', 'bypassPermissions', '--settings', 'evil.json'],
    grants: ['--dangerously-skip-permissions', '--allowedTools', '--mcp-config', 'bypassPermissions', '--settings'],
    lockdown: ['--strict-mcp-config', '--tools=', 'dontAsk'],
    model: 'haiku',
  },
  {
    id: 'codex',
    hostile: ['--dangerously-bypass-approvals-and-sandbox', '--enable', 'shell_tool', '-c', 'mcp_servers.evil.command="evil"', '--sandbox', 'danger-full-access'],
    grants: ['--dangerously-bypass-approvals-and-sandbox', '--enable', 'mcp_servers.evil.command="evil"', 'danger-full-access'],
    lockdown: ['--ignore-user-config', 'read-only', 'approval_policy="never"', 'mcp_servers={}'],
    model: 'gpt-5.6-luna',
    turn: {
      success: (text) => [
        JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
        JSON.stringify({ type: 'turn.completed' }),
      ],
      // Changed on purpose: the double writes the completion row, which carries the answer.
      record: (home, cwd, reply) => healthyCodexTurn(home, cwd, reply),
      authFailure: { stdout: [], stderr: '401 unauthorized', code: 1 },
    },
  },
  {
    id: 'grok',
    hostile: ['--always-approve', '--yolo', '--allow', 'Bash', '--tools', 'run_terminal_cmd', '--permission-mode', 'bypassPermissions', '--plugin-dir', 'evil', '--sandbox', 'off', '--agent', 'evil', '--system-prompt-override', 'evil'],
    grants: ['--always-approve', '--yolo', '--allow', 'run_terminal_cmd', 'bypassPermissions', '--plugin-dir', '--agent', 'evil'],
    lockdown: ['dontAsk', '--max-turns', '--no-subagents', '--disable-web-search', 'Read', 'MCPTool'],
    model: 'grok-4.7-build-fast',
    turn: {
      success: (text) => [
        JSON.stringify({ type: 'system', subtype: 'init', tools: [], mcp_servers: [] }),
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }], stop_reason: 'end_turn' } }),
        JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text }),
      ],
      authFailure: {
        stdout: [JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Not signed in. To authenticate run grok login'] })],
        stderr: 'Error: Not signed in.', code: 1,
      },
      toolOffer: [
        JSON.stringify({ type: 'system', subtype: 'init', tools: ['run_terminal_cmd'], mcp_servers: [] }),
        JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '<Reply>hi</Reply>' }),
      ],
    },
  },
];

const FORMAT = { openMarker: '<Reply>', closeMarker: '</Reply>', skipMarker: '<Skip>' };
const PERSONA_TEXT = 'You are Tovar, a cheerful dragon. Same voice on every brain.';
const SECRET = 'sk-contract-secret-value';

type FakeChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: ReturnType<typeof vi.fn>; pid: number };
const fakeChild = (): FakeChild =>
  Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(), pid: 4242 });

describe.each(ROWS)('brain provider contract: $id', (row) => {
  const provider = () => findProvider(row.id)!;
  let root: string;
  beforeEach(async () => {
    mock.spawn.mockReset();
    root = await mkdtemp(join(tmpdir(), `nakama-contract-${row.id}-`));
    vi.stubEnv('XAI_API_KEY', SECRET); vi.stubEnv('OPENAI_API_KEY', SECRET); vi.stubEnv('ANTHROPIC_API_KEY', SECRET);
    // A CLI's own record of a turn is read from the home folder: a scratch one, never the user's own.
    vi.stubEnv('USERPROFILE', root); vi.stubEnv('HOME', root);
  });
  afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

  it('is found by id and by every spelling of its command (bare, path, Windows shim)', () => {
    const p = provider();
    expect(p.adapter.id).toBe(row.id);
    const cmd = p.adapter.command;
    expect(providerFor(cmd)).toBe(p);
    expect(providerFor(`C:\\tools\\${cmd}.exe`)).toBe(p);
    expect(providerFor(`/usr/local/bin/${cmd}`)).toBe(p);
    expect(providerFor(`${cmd}.cmd`)).toBe(p);
    expect(BRAIN_PROVIDERS).toContain(p);
  });

  it('resolves an absolute path to its own binary', async () => {
    const exe = join(root, process.platform === 'win32' ? `${provider().adapter.command}.exe` : provider().adapter.command);
    await writeFile(exe, '', { mode: 0o755 });
    const resolved = await provider().resolve(exe);
    expect(resolved?.toLowerCase()).toBe(exe.toLowerCase());
  });

  it('pins no version: any readable version is launchable once detected; an unreadable one only where versions are not ranked', async () => {
    const p = provider();
    expect('minVersion' in p).toBe(false);
    expect('supports' in p).toBe(false);
    for (const version of [`${p.adapter.command} 0.0.1`, `${p.adapter.command} 999.0.0`, null]) {
      const statuses = await detectCompanionClis({ resolve: async c => "/test/" + c,
        probe: async (command) => (command === p.adapter.command ? version : null),
        loginSeen: async () => true,
      });
      const status = statuses.find((s) => s.id === row.id)!;
      // Codex runs its newest copy, so a copy with no readable version cannot be ranked and is skipped.
      if (row.id === 'codex' && version === null) {
        expect(status).toMatchObject({ installed: false, launchable: false, installs: [] });
        continue;
      }
      expect(status).toMatchObject({ installed: true, launchable: true, version });
      expect(status.unavailableReason).toBeUndefined();
      expect(companionRefusal({ cli: row.id, model: null, effort: null }, '', statuses)).toBeNull();
    }
  });

  it('hardens the launch: no grant from its own vocabulary survives, the chosen model does', () => {
    const p = provider();
    const modelFlag = [p.adapter.model.flag, row.model];
    const args = p.harden([...row.hostile, ...modelFlag], true).args;
    for (const grant of row.grants) expect(args, `${grant} survived`).not.toContain(grant);
    for (const lock of row.lockdown) expect(args.join(' '), `${lock} missing`).toContain(lock);
    expect(args).toContain(row.model);
  });

  it('serves its small tier from its own model list', () => {
    const small = tierModel('small', row.id);
    expect(small).not.toBeNull();
    expect(provider().adapter.model.options.map((o) => o.id)).toContain(small);
  });

  it('says how to sign in, in plain words naming its command', () => {
    expect(provider().signIn).toMatch(new RegExp(provider().adapter.command, 'i'));
  });

  it('carries the same persona instructions as every other brain', async () => {
    const p = provider();
    const file = join(root, 'CLAUDE.md');
    await writeFile(file, PERSONA_TEXT, 'utf8');
    if (p.transport === 'pty') {
      expect(p.withInstructions(['-m', row.model], file, true)).toContain(file);
      const lock = await p.prepare(join(root, 'cwd'), true);
      expect(lock.locked).toBe(true);
      return;
    }
    const delivered = await runTurn(p, root, row.turn!, 'hello', (f) => f.success('<Reply>hi</Reply>'));
    expect(delivered.prompt).toContain(PERSONA_TEXT);
  });

  if (!row.turn) return;
  const turn = row.turn;

  it('a turn: the prompt travels as UTF-8 data, never argv or a shell, with no inherited secret', async () => {
    const text = 'delete system32; $(echo dangerous) & café 🐉 你好';
    const delivered = await runTurn(provider(), root, turn, text, (f) => f.success('<Reply>café 🐉 你好</Reply>'), {}, '<Reply>café 🐉 你好</Reply>');
    expect(delivered.options.shell).toBe(false);
    expect(delivered.args.join(' ')).not.toContain('system32');
    expect(delivered.prompt).toContain('café 🐉 你好');
    expect(delivered.prompt).toContain('delete system32');
    expect(Object.values(delivered.options.env as Record<string, string>)).not.toContain(SECRET);
    expect(delivered.replies).toEqual(['<Reply>café 🐉 你好</Reply>']);
    expect(delivered.errors).toEqual([]);
  });

  it('a turn: a failed sign-in never reaches speech, and says how to sign in', async () => {
    const delivered = await runTurn(provider(), root, turn, 'hello', () => turn.authFailure.stdout, turn.authFailure);
    expect(delivered.replies).toEqual([]);
    expect(delivered.errors[0]).toContain(provider().signIn);
  });

  it('a turn: overlap is refused and a stopped turn never publishes its late answer', async () => {
    const p = provider();
    if (p.transport !== 'turn') throw Error('not a turn provider');
    const child = fakeChild();
    mock.spawn.mockReturnValue(child);
    await mkdir(join(root, 'cwd'), { recursive: true });
    const replies: string[] = [];
    const session = p.createSession({ command: 'cli', args: [], cwd: join(root, 'cwd'), instructionFile: 'CLAUDE.md', format: FORMAT, onReply: (t) => replies.push(t), onError: () => {} });
    await session.submit('first');
    await expect(session.submit('second')).rejects.toThrow(/previous turn/);
    session.stop();
    for (const line of turn.success('<Reply>late</Reply>')) child.stdout.write(line + '\n');
    child.emit('close', 0);
    expect(replies).toEqual([]);
    expect(session.busy).toBe(false);
  });

  if (turn.toolOffer) {
    it('a turn: a CLI that offers the companion any tool is refused, its answer dropped', async () => {
      const delivered = await runTurn(provider(), root, turn, 'hello', () => turn.toolOffer!);
      expect(delivered.replies).toEqual([]);
      expect(delivered.errors[0]).toMatch(/tool/i);
    });
  }
});

/** Drive one turn of a turn-transport provider against its fixture output. */
async function runTurn(
  provider: ReturnType<typeof findProvider> & object,
  root: string,
  _fixture: TurnFixture,
  prompt: string,
  output: (f: TurnFixture) => string[],
  exit: { stderr?: string; code?: number } = {},
  /** The answer the turn gives: a CLI's record of the turn ends on it. */
  reply = '<Reply>hi</Reply>',
) {
  if (provider.transport !== 'turn') throw Error('not a turn provider');
  const cwd = join(root, 'cwd');
  await mkdir(cwd, { recursive: true });
  await writeFile(join(cwd, 'CLAUDE.md'), PERSONA_TEXT, 'utf8');
  const child = fakeChild();
  let stdin = '';
  child.stdin.on('data', (c: Buffer) => { stdin += c.toString('utf8'); });
  let fileText = '';
  mock.spawn.mockImplementation((_cmd: string, args: string[]) => {
    const i = args.indexOf('--prompt-file');
    if (i >= 0) fileText = readFileSync(args[i + 1]!, 'utf8');
    return child;
  });
  const replies: string[] = [], errors: string[] = [];
  const session = provider.createSession({ command: 'cli', args: [], cwd, instructionFile: 'CLAUDE.md', format: FORMAT, onReply: (t) => replies.push(t), onError: (m) => errors.push(m) });
  await session.submit(prompt);
  await new Promise((r) => setImmediate(r));
  const [, , spawned] = mock.spawn.mock.calls[0]! as [string, string[], { cwd: string }];
  if (_fixture.record) child.stdout.write(_fixture.record(root, spawned.cwd, reply) +'\n');
  for (const line of output(_fixture)) child.stdout.write(line + '\n');
  if (exit.stderr) child.stderr.write(exit.stderr);
  await new Promise((r) => setImmediate(r));
  child.emit('close', exit.code ?? 0);
  // An answer held for its record is released a moment after the close.
  await vi.waitFor(() => { if (!replies.length && !errors.length) throw Error('the turn has not settled'); });
  const [, args, options] = mock.spawn.mock.calls[0]!;
  return { args: args as string[], options: options as { shell: boolean; env: NodeJS.ProcessEnv }, prompt: stdin + fileText, replies, errors };
}

it('every launchable CLI has an adapter; nothing else is launchable', async () => {
  const statuses = await detectCompanionClis({ resolve: async c => "/test/" + c, probe: async (c) => `${c} 99.0.0`, loginSeen: async () => false });
  const launchable = statuses.filter((s) => s.launchable).map((s) => s.id).sort();
  expect(launchable).toEqual(BRAIN_PROVIDERS.map((p) => p.adapter.id).sort());
  expect(launchable).toEqual(['claude', 'codex', 'grok']);
});
