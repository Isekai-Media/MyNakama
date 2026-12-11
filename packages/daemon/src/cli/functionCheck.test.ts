import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mock = vi.hoisted(() => ({ spawn: vi.fn(), resolve: vi.fn() }));
// The Codex finder (providers/codex/installs.ts, since 7a32780d) reads PATH through resolveAllPaths and asks each copy
// its version through execFile: both answer from the same fake as resolvePath, so a bare codex is /bin/codex here.
vi.mock('node:child_process', () => ({
  spawn: mock.spawn, spawnSync: () => ({ status: 0 }),
  execFile: (_file: string, _args: string[], _options: object, done: (error: null, stdout: string) => void) => done(null, 'codex-cli 0.175.0\n'),
}));
vi.mock('./path.js', () => ({ resolvePath: mock.resolve, resolveAllPaths: async (command: string) => [await mock.resolve(command)].filter(Boolean) }));
/** The publisher's Codex places point into the scratch folder, so no Codex installed on this computer is found. */
const noPublisherCodex = (root: string) => {
  vi.stubEnv('LOCALAPPDATA', root); vi.stubEnv('CODEX_HOME', root); vi.stubEnv('CODEX_INSTALL_DIR', '');
};

import { CHECK_PROMPT, checkCliAnswers } from './functionCheck.js';
import { codexGuardArgs } from './providers/codex/guard.js';
import { hardenClaudeArgs } from './providers/claude/guard.js';
import { healthyCodexTurn } from '../testSupport/codexRecordDouble.js';

type Child = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: ReturnType<typeof vi.fn>; pid?: number };

describe('the function check: one short turn through the real guard', () => {
  let workRoot: string, child: Child, stdin: string;
  /** Answers the spawned turn once the check has started it. */
  const answer = (act: (child: Child) => void) => mock.spawn.mockImplementation(() => { setTimeout(() => act(child), 0); return child; });
  beforeEach(async () => {
    vi.clearAllMocks();
    workRoot = await mkdtemp(join(tmpdir(), 'nakama-check-test-'));
    // A Codex turn's record is read from the home folder: a scratch one, never the user's own.
    vi.stubEnv('USERPROFILE', workRoot); vi.stubEnv('HOME', workRoot);
    noPublisherCodex(workRoot);
    child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    stdin = ''; child.stdin.on('data', chunk => { stdin += chunk.toString('utf8'); });
    mock.resolve.mockImplementation(async (command: string) => command.includes('/') ? command : `/bin/${command}`);
  });
  afterEach(async () => { vi.unstubAllEnvs(); await rm(workRoot, { recursive: true, force: true }); });

  it('Codex passes on a non-empty reply, run with the real guard args and the chosen model', async () => {
    // The check's turn is released on its own record, like any Codex turn: the double is written where the
    // turn ran (the folder the spawn was given), and its thread is named first, as Codex does.
    // Changed on purpose: the double writes the completion row, which carries the answer.
    mock.spawn.mockImplementation((_command: string, _args: string[], options: { cwd: string }) => {
      setTimeout(() => {
        child.stdout.write(`${healthyCodexTurn(workRoot, options.cwd, 'ready')}\n${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'ready' } })}\n${JSON.stringify({ type: 'turn.completed' })}\n`);
        child.emit('exit', 0); child.emit('close', 0);
      }, 0);
      return child;
    });
    const outcome = await checkCliAnswers('codex', ['-m', 'gpt-6-astra'], true, { workRoot });
    expect(outcome).toEqual({ ok: true, reply: 'ready' });
    const [command, args, options] = mock.spawn.mock.calls[0]!;
    expect(command).toBe('/bin/codex');
    expect(args).toEqual(codexGuardArgs(['-m', 'gpt-6-astra']));
    expect(options.shell).toBe(false);
    expect(stdin).toContain(CHECK_PROMPT);
    // No viewer identity is challenged: the prompt names no viewer and expects no exact echo.
    expect(stdin).not.toMatch(/canary_|viewer/i);
  });

  it('a CLI that rejects a guard flag fails with the CLI\'s own message', async () => {
    answer(c => {
      c.stderr.write("error: unexpected argument '--ignore-rules' found\n\nUsage: codex exec [OPTIONS]\n");
      c.emit('exit', 2); c.emit('close', 2);
    });
    const outcome = await checkCliAnswers('codex', [], true, { workRoot });
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toContain("unexpected argument '--ignore-rules' found");
  });

  it('an empty answer is not a pass', async () => {
    answer(c => { c.stdout.write(`${JSON.stringify({ type: 'turn.completed' })}\n`); c.emit('exit', 0); c.emit('close', 0); });
    expect((await checkCliAnswers('codex', [], true, { workRoot })).ok).toBe(false);
  });

  it('Claude answers one print-mode turn under its lockdown args, the prompt on stdin', async () => {
    answer(c => { c.stdout.write('ready\n'); c.emit('exit', 0); c.emit('close', 0); });
    const outcome = await checkCliAnswers('claude', ['--model', 'sonnet', '--dangerously-skip-permissions'], true, { workRoot });
    expect(outcome).toEqual({ ok: true, reply: 'ready' });
    const [command, args, options] = mock.spawn.mock.calls[0]!;
    expect(command).toBe('/bin/claude');
    expect(args).toEqual(['-p', ...hardenClaudeArgs(['--model', 'sonnet'], true).args]);
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(options.shell).toBe(false);
    expect(stdin).toBe(CHECK_PROMPT);
  });

  it('Claude refusing a flag fails with its own message, and the check leaves no folder behind', async () => {
    answer(c => { c.stderr.write("error: unknown option '--strict-mcp-config'\n"); c.emit('exit', 1); c.emit('close', 1); });
    const outcome = await checkCliAnswers('claude', [], true, { workRoot });
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toContain("unknown option '--strict-mcp-config'");
    expect(await readdir(workRoot)).toEqual([]);
  });

  it('a CLI that is not on PATH, or has no adapter, fails in plain words without starting anything', async () => {
    mock.resolve.mockResolvedValue(null);
    expect(await checkCliAnswers('codex', [], true, { workRoot })).toMatchObject({ ok: false, reason: expect.stringContaining('not found') });
    expect(await checkCliAnswers('gemini', [], true, { workRoot })).toMatchObject({ ok: false, reason: expect.stringContaining('no supported') });
    expect(mock.spawn).not.toHaveBeenCalled();
  });
});

describe('a check always settles, even when its process will not die', () => {
  let workRoot: string;
  const hung = (over: object = {}) => Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(), ...over });
  beforeEach(async () => {
    vi.clearAllMocks();
    workRoot = await mkdtemp(join(tmpdir(), 'nakama-check-test-'));
    vi.stubEnv('USERPROFILE', workRoot); vi.stubEnv('HOME', workRoot);
    noPublisherCodex(workRoot);
    mock.resolve.mockImplementation(async (command: string) => command.includes('/') ? command : `/bin/${command}`);
  });
  afterEach(async () => { vi.unstubAllEnvs(); await rm(workRoot, { recursive: true, force: true }); });
  const fast = () => ({ workRoot, timeoutMs: 20, closeGraceMs: 20 });

  it('Claude: a child that never closes after the timeout ends as a failure that names its PID', async () => {
    const child = hung({ pid: 4242 });
    mock.spawn.mockReturnValue(child);
    const outcome = await checkCliAnswers('claude', [], true, fast());
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toContain('did not answer in time');
    expect(outcome.reason).toContain('4242');
  });

  it('Claude: a kill that throws is not swallowed into a hang', async () => {
    const child = hung({ kill: vi.fn(() => { throw new Error('access denied'); }) });
    mock.spawn.mockReturnValue(child);
    const outcome = await checkCliAnswers('claude', [], true, fast());
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toContain('could not be stopped');
  });

  it('Codex: a turn whose process never closes ends as a failure too', async () => {
    const child = hung({ pid: 4343 });
    mock.spawn.mockReturnValue(child);
    const outcome = await checkCliAnswers('codex', [], true, fast());
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toContain('did not answer in time');
    expect(outcome.reason).toContain('could not be stopped');
    expect(outcome.reason).toContain('4343');
  });
});
