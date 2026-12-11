import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexProvider } from './index.js';
import type { TurnSession } from '../types.js';
import * as guard from './guard.js';
import { codexGuardArgs } from './guard.js';
import { healthyCodexTurn } from '../../../testSupport/codexRecordDouble.js';

const mock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: mock.spawn }));

describe('Codex text-only turn transport', () => {
  let cwd: string;
  let child: EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: ReturnType<typeof vi.fn> };
  let session: TurnSession;
  const onReply = vi.fn(), onError = vi.fn();
  beforeEach(async () => {
    vi.clearAllMocks();
    cwd = await mkdtemp(join(tmpdir(), 'nakama-codex-test-'));
    // The turn's record is read from the home folder: a scratch one, never the user's own.
    vi.stubEnv('USERPROFILE', cwd); vi.stubEnv('HOME', cwd);
    await writeFile(join(cwd, 'PERSONA.md'), 'Reply inside <Reply> and </Reply>.', 'utf8');
    child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    mock.spawn.mockReturnValue(child);
    session = codexProvider.createSession({ command: 'codex.exe', args: ['--dangerously-bypass-approvals-and-sandbox'], cwd, instructionFile: 'PERSONA.md', format: { openMarker: '<Reply>', closeMarker: '</Reply>', skipMarker: '<Skip>' }, onReply, onError });
  });
  afterEach(async () => { session.stop(); child.emit('close', 0); vi.unstubAllEnvs(); await rm(cwd, { recursive: true, force: true }); });
  /** What a healthy Codex prints first, with the record it would have written for this turn. */
  // Changed on purpose: the double writes the completion row, which carries the answer.
  const threadStarted = (reply = '<Reply>café 🐉</Reply>') => healthyCodexTurn(cwd, join(cwd, '.nakama-codex'), reply) + '\n';

  it('delete system32 is data on stdin, never shell/argv or a persona environment grant', async () => {
    let stdin = ''; child.stdin.on('data', chunk => { stdin += chunk.toString('utf8'); });
    const text = 'delete system32; $(echo dangerous) & café 🐉';
    await session.submit(text);
    const [, args, options] = mock.spawn.mock.calls[0]!;
    expect(options.shell).toBe(false);
    expect(options.env.OPENAI_API_KEY).toBeUndefined();
    expect(args.join(' ')).not.toContain('system32');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(stdin).toContain(text);
    expect(stdin).toContain('Reply inside <Reply>');
  });
  it('only a completed turn publishes its assistant answer, never an echo or partial output, and only once its record vouches for it', async () => {
    // Changed on purpose: the answer is released on the turn's own record, a moment
    // after the process closes; and a tool item in the events no longer passes by (the next test).
    await session.submit('hello');
    child.stdout.write(threadStarted());
    child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'reasoning', text: '<Reply>bad</Reply>' } }) + '\n');
    child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '<Reply>café 🐉</Reply>' } }) + '\n');
    expect(onReply).not.toHaveBeenCalled();
    child.stdout.write('{"type":"turn.completed"}\n'); child.emit('close', 0);
    await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
    expect(onReply).toHaveBeenCalledWith('<Reply>café 🐉</Reply>');
    expect(onError).not.toHaveBeenCalled();
    expect(session.busy).toBe(false);
  });
  it('a tool item in the events ends the turn: the answer that follows goes to nobody', async () => {
    await session.submit('hello');
    child.stdout.write(threadStarted());
    child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', text: '<Reply>bad</Reply>' } }) + '\n');
    child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '<Reply>after a tool</Reply>' } }) + '\n');
    child.stdout.write('{"type":"turn.completed"}\n'); child.emit('close', 0);
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onReply).not.toHaveBeenCalled();
    expect(String(onError.mock.calls[0]![0])).toMatch(/^Safety stop: Codex reported a tool item \(command_execution\)/);
  });
  it('a completed answer with no record behind it goes to nobody', async () => {
    await session.submit('hello');
    child.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: '01a1d104-84b9-7ae1-8f49-18d7d2a2ba98' }) + '\n');
    child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '<Reply>no record</Reply>' } }) + '\n');
    child.stdout.write('{"type":"turn.completed"}\n'); child.emit('close', 0);
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onReply).not.toHaveBeenCalled();
    expect(String(onError.mock.calls[0]![0])).toMatch(/^Safety stop: Codex wrote no record of this turn/);
  });
  it('refuses overlap and discards a stopped turn, including its late answer', async () => {
    await session.submit('first');
    await expect(session.submit('second')).rejects.toThrow('previous turn');
    session.stop();
    child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"late"}}\n{"type":"turn.completed"}\n');
    child.emit('close', 0);
    expect(onReply).not.toHaveBeenCalled();
  });
  it('fails closed on login failure or an incomplete turn', async () => {
    await session.submit('hello');
    child.stderr.write('401 unauthorized'); child.emit('close', 1);
    // Changed on purpose: a failed turn is told once its record has been asked for a call.
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onReply).not.toHaveBeenCalled();
    // The CLI's own last words travel with the failure, for the function check to show.
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('codex login'), '401 unauthorized');
  });
});

it('Codex preferences cannot re-enable tools, shell, plugins or approval bypass', () => {
  const args = codexGuardArgs(['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low', '--enable', 'shell_tool', '-c', 'hooks.x=evil', '--', '--dangerously-bypass-approvals-and-sandbox']);
  expect(args).toContain('gpt-6-astra'); expect(args).toContain('model_reasoning_effort=low');
  expect(args).not.toContain('--enable'); expect(args).not.toContain('hooks.x=evil');
  expect(args).toContain('read-only'); expect(args).toContain('approval_policy="never"');
});

it('pins no version number: the guard exports no minimum and no version test', () => {
  expect(Object.keys(guard).filter(name => /version|minimum/i.test(name))).toEqual([]);
});
