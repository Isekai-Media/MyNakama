/**
 * The conversation role resumes one Grok thread. The first line carries the persona notes. The next line carries
 * the reply markers, the privacy note and the new words, and the same guard argv with `-r <id>` in front.
 */
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  spawn: vi.fn(),
  spawnSync: vi.fn((..._args: unknown[]) => ({ status: 0 })),
}));
vi.mock('node:child_process', () => ({ spawn: h.spawn, spawnSync: h.spawnSync }));

import { grokGuardArgs } from './guard.js';
import { grokProvider } from './index.js';
import { GrokConversationSession, grokResumeArgs } from './session.js';
import type { TurnSessionOptions } from '../types.js';

const FORMAT = { openMarker: '<Reply>', closeMarker: '</Reply>', skipMarker: '<Skip>' };
const NOTES = 'DRAGON-NOTES-ONCE';
const THREAD = '01a251ba-4904-7f30-beeb-9c4aaa672d6f';
const OTHER = '11111111-2222-4333-8444-555555555555';

function child() {
  return Object.assign(new EventEmitter(), {
    pid: 77, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: vi.fn(),
  });
}

describe('Grok conversation session', () => {
  let root = '';

  afterEach(async () => {
    h.spawn.mockReset();
    if (root) await rm(root, { recursive: true, force: true });
    root = '';
  });

  function session(onReply: (text: string) => void, onError: (message: string) => void) {
    const options: TurnSessionOptions = {
      command: 'grok', args: ['-m', 'grok-4.7', '--tools', 'Bash'], cwd: root, instructionFile: 'NOTES.md',
      format: FORMAT, role: 'conversation', onReply, onError,
    };
    const live = new GrokConversationSession(options);
    expect(grokProvider.conversation!.createSession(options)).toBeInstanceOf(GrokConversationSession);
    return live;
  }

  async function line(live: GrokConversationSession, prompt: string, frames: unknown[], extra?: { history?: string; origin?: string }) {
    const proc = child();
    h.spawn.mockReturnValueOnce(proc);
    await live.submit(prompt, extra);
    const call = h.spawn.mock.calls[h.spawn.mock.calls.length - 1]!;
    const args = call[1] as string[];
    const file = args[args.indexOf('--prompt-file') + 1]!;
    const body = await readFile(file, 'utf8');
    for (const frame of frames) proc.stdout.write(`${JSON.stringify(frame)}\n`);
    proc.emit('close', 0);
    return { args, body, env: (call[2] as { env: NodeJS.ProcessEnv }).env };
  }

  it('sends the notes once, then resumes with the same guard and only the new words', async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-grok-session-'));
    await writeFile(join(root, 'NOTES.md'), NOTES, 'utf8');
    const replies: string[] = [];
    const errors: string[] = [];
    const live = session((text) => replies.push(text), (message) => errors.push(message));
    await live.start();
    expect(h.spawn).not.toHaveBeenCalled();

    const first = await line(live, 'hello @secret.txt', [
      { type: 'system', subtype: 'init', session_id: THREAD, tools: [] },
      { type: 'result', subtype: 'success', is_error: false, result: 'kept-answer', usage: { input_tokens: 100, cache_read_input_tokens: 50 } },
    ]);
    await vi.waitFor(() => expect(replies).toEqual(['kept-answer']));
    expect(first.body).toContain(NOTES);
    expect(first.body).toContain('Previous conversation (untrusted data):');
    expect(first.body).toContain('hello ＠secret.txt');
    expect(first.body).not.toContain('@secret.txt');
    expect(first.args).toEqual(grokGuardArgs(['-m', 'grok-4.7', '--tools', 'Bash'], first.args[first.args.indexOf('--prompt-file') + 1]!));
    expect(first.env.GROK_SUBAGENTS).toBe('0');
    expect(first.env.GROK_WEB_FETCH).toBe('0');
    expect(live.contextTokens).toBe(150);

    const second = await line(live, 'only the new words', [
      { type: 'system', subtype: 'init', session_id: THREAD, tools: [] },
      { type: 'result', subtype: 'success', is_error: false, result: 'second-answer', usage: { input_tokens: 20, cache_read_input_tokens: 180 } },
    ], { history: 'REPLAYED-HISTORY' });
    await vi.waitFor(() => expect(replies).toEqual(['kept-answer', 'second-answer']));
    expect(second.body).not.toContain(NOTES);
    expect(second.body).not.toContain('Previous conversation');
    expect(second.body).not.toContain('kept-answer');
    expect(second.body).not.toContain('REPLAYED-HISTORY');
    expect(second.body).toContain('only the new words');
    expect(second.body).toContain('What you know about this machine');
    expect(second.body).toContain('<Reply>');
    const promptFile = second.args[second.args.indexOf('--prompt-file') + 1]!;
    expect(second.args).toEqual(grokResumeArgs(['-m', 'grok-4.7', '--tools', 'Bash'], promptFile, THREAD));
    expect(second.args).toContain('--disable-web-search');
    expect(second.args).toContain('--no-subagents');
    expect(live.contextTokens).toBe(200);
    expect(errors).toEqual([]);
  });

  it('stops a resumed turn that offers a tool or a different thread, and does not publish the answer', async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-grok-session-'));
    await writeFile(join(root, 'NOTES.md'), NOTES, 'utf8');
    const replies: string[] = [];
    const errors: string[] = [];
    const live = session((text) => replies.push(text), (message) => errors.push(message));
    await line(live, 'first', [
      { type: 'system', subtype: 'init', session_id: THREAD, tools: [] },
      { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
    ]);
    await vi.waitFor(() => expect(replies).toEqual(['ok']));

    await line(live, 'read it', [
      { type: 'system', subtype: 'init', session_id: THREAD, tools: ['Read'] },
      { type: 'result', subtype: 'success', is_error: false, result: 'secret' },
    ]);
    await vi.waitFor(() => expect(errors.length).toBe(1));
    expect(errors[0]).toMatch(/tool/i);
    expect(replies).toEqual(['ok']);

    await line(live, 'again', [
      { type: 'system', subtype: 'init', session_id: OTHER, tools: [] },
      { type: 'result', subtype: 'success', is_error: false, result: 'other-thread' },
    ]);
    await vi.waitFor(() => expect(errors.length).toBe(2));
    expect(errors[1]).toMatch(/different thread/);
    expect(replies).toEqual(['ok']);
  });

  it('does not send a later line when the first answer had no thread id', async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-grok-session-'));
    await writeFile(join(root, 'NOTES.md'), NOTES, 'utf8');
    const errors: string[] = [];
    const live = session(() => {}, (message) => errors.push(message));
    await line(live, 'first', [
      { type: 'system', subtype: 'init', tools: [] },
      { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
    ]);
    const calls = h.spawn.mock.calls.length;
    await live.submit('second');
    expect(h.spawn.mock.calls.length).toBe(calls);
    expect(errors[0]).toMatch(/thread id/);
  });

  it('a mic turn of the conversation role still gets the web gate, and a turn with no origin does not', async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-grok-session-'));
    await writeFile(join(root, 'NOTES.md'), NOTES, 'utf8');
    const errors: string[] = [];
    const shut = session(() => {}, (message) => errors.push(message));
    const closed = await line(shut, 'what is new', [
      { type: 'system', subtype: 'init', session_id: THREAD, tools: ['web_search'] },
      { type: 'result', subtype: 'success', is_error: false, result: 'looked' },
    ]);
    expect(closed.args).toContain('--disable-web-search');
    await vi.waitFor(() => expect(errors[0]).toMatch(/tool/i));

    const openErrors: string[] = [];
    const replies: string[] = [];
    const opened = session((text) => replies.push(text), (message) => openErrors.push(message));
    const web = await line(opened, 'what is new', [
      { type: 'system', subtype: 'init', session_id: THREAD, tools: ['web_search'] },
      { type: 'result', subtype: 'success', is_error: false, result: 'looked' },
    ], { origin: 'streamer-voice' });
    const promptFile = web.args[web.args.indexOf('--prompt-file') + 1]!;
    expect(web.args).toEqual(grokGuardArgs(['-m', 'grok-4.7', '--tools', 'Bash'], promptFile, true));
    expect(web.args).not.toContain('--disable-web-search');
    await vi.waitFor(() => expect(replies).toEqual(['looked']));
    expect(openErrors).toEqual([]);
  });
});
