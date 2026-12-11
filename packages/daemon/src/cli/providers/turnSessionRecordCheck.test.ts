/**
 * The shared turn transport holds a turn's answer until the CLI's own record vouches for it, when the protocol
 * offers a record check (Codex per turn). A stop sends the answer to nobody: counted through `onRefused`, and
 * never kept in the replayed history. A protocol with no check (Grok) is released as it always was.
 *
 * The rules (from a review's findings and its rulings):
 *  - a stop that keeps the role (a call in an otherwise verified turn) ends that turn through `onDropped`, and the
 *    session takes the next turn; any other stop is told through `onError`, which stops the role;
 *  - a failed turn's record is still asked for a call, which is counted once; the failure is told as it was;
 *  - a record the check found and could not delete is told through `onRecordLeft`.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
const h = vi.hoisted(() => ({ spawn: vi.fn(), spawnSync: vi.fn(() => ({ status: 0 })) }));
vi.mock('node:child_process', () => ({ spawn: h.spawn, spawnSync: h.spawnSync }));
vi.mock('node:fs/promises', () => ({ mkdir: async () => {}, readFile: async () => '', rm: async () => {}, writeFile: async () => {} }));
import { TurnSession } from './turnSession.js';
import { SAFETY_STOPPED_TURN } from './conversation/refusal.js';
import type { TurnProtocol, TurnRecordCheck, TurnSignal, TurnStop, TurnVerdict } from './types.js';

const ANSWER = '<Reply>what chat asked for</Reply>';
const CALL: TurnStop = { reason: 'Codex tried to use a helper agent (collaboration.spawn_agent), which Nakama does not allow.', what: 'a helper agent call', call: 'collaboration.spawn_agent' };
const NO_RECORD: TurnStop = { reason: 'Codex wrote no record of this turn that Nakama can trust, so its tools could not be checked.', what: 'no record of the turn' };

type Child = EventEmitter & { pid: number; stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; kill: ReturnType<typeof vi.fn> };
function child(pid = 100): Child & { body: () => string } {
  const made = Object.assign(new EventEmitter(), { pid, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: vi.fn() });
  let body = ''; made.stdin.on('data', (chunk) => { body += chunk.toString('utf8'); });
  h.spawn.mockReturnValue(made);
  return Object.assign(made, { body: () => body });
}
/** A record check whose two answers a test sets. */
function check(over: Partial<TurnRecordCheck> = {}): TurnRecordCheck & { verdict: ReturnType<typeof vi.fn>; failed: ReturnType<typeof vi.fn>; noted: unknown[] } {
  const noted: unknown[] = [];
  return { noted, note: (event: Record<string, unknown>) => { noted.push(event); }, verdict: vi.fn(async (): Promise<TurnVerdict> => ({})), failed: vi.fn(async (): Promise<TurnVerdict> => ({})), ...over } as never;
}
function setup(record: TurnRecordCheck | undefined, read: (event: Record<string, unknown>) => TurnSignal = () => ({ reply: ANSWER, completed: true }), callbacks: { dropped?: boolean } = { dropped: true }) {
  const first = child();
  const onReply = vi.fn(), onError = vi.fn(), onRefused = vi.fn(), onDropped = vi.fn(), onRecordLeft = vi.fn();
  const protocol: TurnProtocol = { name: 'Test', workDir: '.test', delivery: 'stdin', args: () => [], read, signIn: '', signInPattern: /login/,
    ...(record ? { recordCheck: () => record } : {}) };
  const session = new TurnSession(protocol, { command: 'fake', args: [], cwd: '.', instructionFile: 'test', format: {} as never, onReply, onError, onRefused, onRecordLeft,
    ...(callbacks.dropped ? { onDropped } : {}) });
  return { child: first, session, onReply, onError, onRefused, onDropped, onRecordLeft };
}
const finish = (made: Child, code = 0) => { made.stdout.write('{"type":"x"}\n'); made.emit('close', code); };
const settled = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
afterEach(() => vi.clearAllMocks());

it('a protocol with no record check releases its answer when the process closes, as it always did', async () => {
  const { child: made, session, onReply, onRefused } = setup(undefined);
  await session.submit('hello'); finish(made);
  expect(onReply).toHaveBeenCalledWith(ANSWER);
  expect(onRefused).not.toHaveBeenCalled();
});

it('a protocol with no record check tells a failed turn at once, as it always did', async () => {
  const { child: made, session, onError } = setup(undefined, () => ({ failure: 'Grok turn failed.' }));
  await session.submit('hello'); finish(made);
  expect(onError).toHaveBeenCalledWith('Grok turn failed.', undefined);
});

it('the answer waits for the record, the record is asked about that answer, and the session stays busy until it has spoken', async () => {
  let vouch!: (verdict: TurnVerdict) => void;
  const record = check({ verdict: vi.fn(() => new Promise<TurnVerdict>((resolve) => { vouch = resolve; })) });
  const { child: made, session, onReply } = setup(record);
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(vouch).toBeTypeOf('function'));
  expect(record.noted).toEqual([{ type: 'x' }]); // every event is handed to the check
  expect(record.verdict).toHaveBeenCalledWith(ANSWER);
  expect(onReply).not.toHaveBeenCalled();
  expect(session.busy).toBe(true);
  await expect(session.submit('second')).rejects.toThrow('previous turn');
  vouch({});
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledWith(ANSWER));
  expect(session.busy).toBe(false);
});

it('a stop that means the check itself failed sends the answer to nobody and is told as a safety stop: counted, in plain words, with no text of the turn', async () => {
  const { child: made, session, onReply, onError, onRefused, onDropped } = setup(check({ verdict: vi.fn(async () => ({ stop: NO_RECORD })) }));
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(onReply).not.toHaveBeenCalled();
  expect(onDropped).not.toHaveBeenCalled();
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(onRefused).toHaveBeenCalledWith(NO_RECORD);
  const message = String(onError.mock.calls[0]![0]);
  expect(message.startsWith(SAFETY_STOPPED_TURN)).toBe(true);
  expect(message).not.toContain('what chat asked for');
  expect(session.busy).toBe(false);
});

it('RED (finding 2): a call in an otherwise verified turn drops that one answer: counted, not told as an error, and the next turn is taken in a fresh process', async () => {
  let verdict: TurnVerdict = { stop: CALL, keepsRole: true };
  const { child: made, session, onReply, onError, onRefused, onDropped } = setup(check({ verdict: vi.fn(async () => verdict) }));
  await session.submit('asked for a helper'); finish(made);
  await vi.waitFor(() => expect(onDropped).toHaveBeenCalledTimes(1));
  expect(onDropped).toHaveBeenCalledWith(CALL);
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(onRefused).toHaveBeenCalledWith(CALL);
  expect(onError).not.toHaveBeenCalled();
  expect(onReply).not.toHaveBeenCalled();
  expect(session.busy).toBe(false);
  // The next chat line: a new process, and nothing of the refused turn in what it is told.
  verdict = {};
  const next = child(101);
  await session.submit('next line from chat');
  await vi.waitFor(() => expect(next.body()).toContain('Current message:'));
  expect(h.spawn).toHaveBeenCalledTimes(2);
  expect(next.body()).toContain('next line from chat');
  expect(next.body()).not.toContain('asked for a helper');
  expect(next.body()).not.toContain('what chat asked for');
  finish(next);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledWith(ANSWER));
  expect(onRefused).toHaveBeenCalledTimes(1); // the refused prompt was not sent again
});

it('a caller with no way to hear a dropped turn is told it as a safety stop', async () => {
  const { child: made, session, onError, onRefused } = setup(check({ verdict: vi.fn(async () => ({ stop: CALL, keepsRole: true })) }), undefined, { dropped: false });
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(String(onError.mock.calls[0]![0]).startsWith(SAFETY_STOPPED_TURN)).toBe(true);
  expect(onRefused).toHaveBeenCalledTimes(1);
});

it('a check that throws is a stop that does not keep the role, never a release', async () => {
  const { child: made, session, onReply, onError, onRefused, onDropped } = setup(check({ verdict: vi.fn(async () => { throw new Error('EACCES'); }) }));
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(onReply).not.toHaveBeenCalled();
  expect(onDropped).not.toHaveBeenCalled();
  expect(onRefused).toHaveBeenCalledWith(expect.objectContaining({ what: 'a record check that failed' }));
});

it('a turn stopped while the record is being read delivers nothing and counts nothing', async () => {
  let vouch!: (verdict: TurnVerdict) => void;
  const { child: made, session, onReply, onError, onRefused, onDropped } = setup(check({ verdict: vi.fn(() => new Promise<TurnVerdict>((resolve) => { vouch = resolve; })) }));
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(vouch).toBeTypeOf('function'));
  session.stop();
  vouch({ stop: CALL, keepsRole: true });
  await settled();
  for (const heard of [onReply, onError, onRefused, onDropped]) expect(heard).not.toHaveBeenCalled();
  expect(session.busy).toBe(false);
});

it('RED (finding 3): a failed turn whose record holds a call: the call is counted once, and the failure is told as the failure it was', async () => {
  // Changed on purpose (was: the record is not asked for a failed turn).
  const record = check({ failed: vi.fn(async () => ({ stop: CALL })) });
  const { child: made, session, onReply, onError, onRefused, onDropped } = setup(record, () => ({ failure: 'Codex turn failed.' }));
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(record.failed).toHaveBeenCalledTimes(1);
  expect(record.verdict).not.toHaveBeenCalled();
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(onRefused).toHaveBeenCalledWith(CALL);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith('Codex turn failed.', undefined);
  expect(onReply).not.toHaveBeenCalled();
  expect(onDropped).not.toHaveBeenCalled();
  expect(session.busy).toBe(false);
});

it.each([
  ['a nonzero exit', () => ({ reply: ANSWER, completed: true }), 1, /did not return a completed answer/],
  ['no answer', () => ({ completed: true }), 0, /did not return a completed answer/],
  ['a turn that never completed', () => ({ reply: ANSWER }), 0, /did not return a completed answer/],
] as const)('RED (finding 3): %s is a failed turn too: its record is asked for a call', async (_name, read, code, words) => {
  const record = check({ failed: vi.fn(async () => ({ stop: CALL })) });
  const { child: made, session, onError, onRefused, onReply } = setup(record, read as never);
  await session.submit('hello'); finish(made, code);
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(String(onError.mock.calls[0]![0])).toMatch(words);
  expect(onReply).not.toHaveBeenCalled();
});

it('a failed turn with no call in its record stays an ordinary failure: nothing is counted', async () => {
  const record = check();
  const { child: made, session, onError, onRefused } = setup(record, () => ({ failure: 'Codex turn failed.' }));
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('Codex turn failed.', undefined));
  expect(record.failed).toHaveBeenCalledTimes(1);
  expect(onRefused).not.toHaveBeenCalled();
});

it('a failed turn whose record cannot be asked is still told as the failure it was', async () => {
  const { child: made, session, onError, onRefused } = setup(check({ failed: vi.fn(async () => { throw new Error('EACCES'); }) }), () => ({ failure: 'Codex turn failed.' }));
  await session.submit('hello'); finish(made);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('Codex turn failed.', undefined));
  expect(onRefused).not.toHaveBeenCalled();
});

const ITEM: TurnStop = { reason: 'Codex reported a tool item (collab_tool_call) in its turn, which Nakama does not allow.', what: 'a tool item in the stream', call: 'collab_tool_call' };
const streamStop = (event: Record<string, unknown>): TurnSignal => (event.type === 'tool' ? { stop: ITEM } : { reply: ANSWER, completed: true });

it('a stop read off the stream ends the turn where it is: the process is killed, the answer goes to nobody, and it is counted once', async () => {
  const record = check({ failed: vi.fn(async () => ({ stop: CALL })) }); // the record holds the call too: still one count
  const { child: made, session, onReply, onError, onRefused } = setup(record, streamStop);
  await session.submit('hello');
  made.stdout.write('{"type":"tool"}\n');
  await vi.waitFor(() => expect(process.platform === 'win32' ? h.spawnSync : made.kill).toHaveBeenCalled());
  made.stdout.write('{"type":"answer"}\n'); made.emit('close', 0);
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(onReply).not.toHaveBeenCalled();
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(onRefused).toHaveBeenCalledWith(ITEM);
  expect(String(onError.mock.calls[0]![0]).startsWith(SAFETY_STOPPED_TURN)).toBe(true);
  expect(record.verdict).not.toHaveBeenCalled();
});

it('RED (finding 2): a stream stop on a turn whose declared list was the measured one drops that turn and keeps the role', async () => {
  const { child: made, session, onError, onRefused, onDropped } = setup(check({ failed: vi.fn(async () => ({ surfaceOk: true })) }), streamStop);
  await session.submit('hello');
  made.stdout.write('{"type":"tool"}\n'); made.emit('close', 0);
  await vi.waitFor(() => expect(onDropped).toHaveBeenCalledWith(ITEM));
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
});

it('RED (ruling 1): a record that was found and could not be deleted is told, whatever the verdict', async () => {
  for (const verdict of [{ recordLeft: true }, { stop: CALL, keepsRole: true, recordLeft: true }, { stop: NO_RECORD, recordLeft: true }] as TurnVerdict[]) {
    const { child: made, session, onRecordLeft, onReply, onError, onDropped } = setup(check({ verdict: vi.fn(async () => verdict) }));
    await session.submit('hello'); finish(made);
    await vi.waitFor(() => expect(onReply.mock.calls.length + onError.mock.calls.length + onDropped.mock.calls.length).toBe(1));
    expect(onRecordLeft).toHaveBeenCalledTimes(1);
  }
  const failed = setup(check({ failed: vi.fn(async () => ({ recordLeft: true })) }), () => ({ failure: 'Codex turn failed.' }));
  await failed.session.submit('hello'); finish(failed.child);
  await vi.waitFor(() => expect(failed.onError).toHaveBeenCalled());
  expect(failed.onRecordLeft).toHaveBeenCalledTimes(1);
});

it('RED (the ruled reading): the record check is given the very environment the turn\'s process is launched with', async () => {
  const made = child();
  const recordCheck = vi.fn((_turn: { cwd: string; began: number; env: NodeJS.ProcessEnv }) => check());
  const protocol: TurnProtocol = { name: 'Test', workDir: '.test', delivery: 'stdin', args: () => [], read: () => ({ reply: ANSWER, completed: true }), signIn: '', signInPattern: /login/,
    env: { GUARD: 'on' }, recordCheck };
  const session = new TurnSession(protocol, { command: 'fake', args: [], cwd: '.', instructionFile: 'test', format: {} as never, onReply: vi.fn(), onError: vi.fn() });
  await session.submit('hello'); finish(made);
  const launched = (h.spawn.mock.calls[0]![2] as { env: NodeJS.ProcessEnv }).env;
  expect(launched.GUARD).toBe('on');
  expect(recordCheck.mock.calls[0]![0].env).toBe(launched);
});

it('a turn stopped before its process closed still has its record asked, so the record does not stay behind', async () => {
  const record = check();
  const { child: made, session, onError, onRefused } = setup(record);
  await session.submit('hello');
  session.stop();
  finish(made);
  await vi.waitFor(() => expect(record.failed).toHaveBeenCalledTimes(1));
  await settled();
  expect(onError).not.toHaveBeenCalled();
  expect(onRefused).not.toHaveBeenCalled();
});
