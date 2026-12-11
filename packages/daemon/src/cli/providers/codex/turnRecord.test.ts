/**
 * What a per-turn Codex role's own record says about its turn. The shapes are the live record's (Codex 0.167.0,
 * 2026-11-12, eight real records): a `session_meta` first row naming the thread and its
 * folder, one `task_started` row, one `response_item` / `additional_tools` row, a `function_call` or
 * `custom_tool_call` row per call, and a last `task_complete` row carrying the turn's id and its answer. In those
 * records the JSON event stream of a turn that made three calls reported none of them; the record held all three.
 *
 * The rules (from a review's findings and its rulings): a record is evidence only when it is
 * complete for its own turn and every row can be classified; a call in an otherwise verified record drops that
 * turn and keeps the role, anything else means the check itself failed; a failed turn's record is still read for
 * a call; and the one record just judged is deleted, under three checks, and nothing else ever is.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexSessionsDay, codexTurnRows, writeCodexTurn } from '../../../testSupport/codexRecordDouble.js';
import { collaboration, exec, fn, functions } from './conversation/__fixtures__/surface.js';
import { codexGuardArgs } from './guard.js';
import { conversationLaunchArgs } from './conversation/launch.js';
import { surfaceProblem, turnCallProblem, TURN_SURFACE } from './conversation/safety.js';
import { callInTurnRecord, codexSessionsRoot, CodexTurnRecord, judgeTurnRecord } from './turnRecord.js';
import { codexProtocol } from './index.js';

const REPLY = '<Reply>hello chat</Reply>';
const row = (payload: Record<string, unknown>) => ({ type: 'response_item', payload });
const call = (name: string, namespace?: string) => row({ type: 'function_call', status: 'completed', name, ...(namespace ? { namespace } : {}), arguments: '{"x":"what chat said"}', call_id: 'call_1' });
const execCall = () => row({ type: 'custom_tool_call', status: 'completed', name: 'exec', input: "text('what chat said')", call_id: 'call_2' });
const clock = () => ({ type: 'namespace', name: 'clock', tools: [fn('sleep')] });
/** The small model's list (the analyst role): three tools, measured the same day. */
const small = () => ({ type: 'namespace', name: 'functions', tools: [exec(), fn('wait'), fn('request_user_input')] });
const CWD = join(tmpdir(), 'nakama-turn-record-cwd', '.nakama-codex');
/** One turn's rows, as the double writes them. */
const turn = (options: Parameters<typeof codexTurnRows>[2] = {}, reply = REPLY) => codexTurnRows(CWD, reply, options);

describe('the per-turn line switches the helper agents and the clock off', () => {
  const args = codexGuardArgs(['-m', 'gpt-6-astra']);
  const disabled = args.flatMap((arg, i) => (arg === '--disable' ? [args[i + 1]] : []));

  it('goals and the clock are switched off, as on the conversation line', () => {
    expect(disabled).toContain('sleep_tool');
    expect(disabled).toContain('goals');
  });

  it('the helper-agent tools are removed by the one key that removes them', () => {
    const at = args.indexOf('features.multi_agent_v2.disable_native_tools=true');
    expect(at).toBeGreaterThan(0);
    expect(args[at - 1]).toBe('-c');
  });

  it('the turn writes a record: the line no longer asks for none', () => {
    expect(args).not.toContain('--ephemeral');
    expect(args.at(-1)).toBe('-'); // the prompt still arrives on stdin
  });

  it('one list of switch-offs serves both lines, and the conversation line is as it was', () => {
    const line = conversationLaunchArgs({ model: 'gpt-6-astra' }, 'C:/x', 'C:/x/notes.md', [], new Set(['--no-daemon']));
    const conversation = line.flatMap((arg, i) => (arg === '--disable' ? [line[i + 1]] : []));
    expect(conversation).toEqual(disabled);
    expect(line.join(' ')).not.toContain('disable_native_tools');
  });
});

describe("the per-turn roles' declared list is an allow-list", () => {
  it('the measured four pass, and so does a model that declares fewer of them', () => {
    expect(surfaceProblem([functions()], TURN_SURFACE)).toBeUndefined();
    expect(surfaceProblem([small()], TURN_SURFACE)).toBeUndefined();
  });

  it('helper agents back on the list are named', () => {
    expect(surfaceProblem([functions(), collaboration()], TURN_SURFACE)).toMatch(/helper agents are on/);
  });

  it('the clock back on the list is named', () => {
    expect(surfaceProblem([functions(), clock()], TURN_SURFACE)).toMatch(/clock/);
  });

  it('a tool the judge does not know is refused, wherever a later Codex build puts it: a tool, a namespace, a nested tool, another kind', () => {
    const more = functions(); more.tools.push(fn('read_file'));
    expect(surfaceProblem([more], TURN_SURFACE)).toMatch(/functions\.read_file/);
    expect(surfaceProblem([functions(), { type: 'namespace', name: 'browser', tools: [fn('open')] }], TURN_SURFACE)).toMatch(/browser/);
    expect(surfaceProblem([functions(), { type: 'namespace', name: 'future_tools', tools: [] }], TURN_SURFACE)).toMatch(/future_tools/);
    expect(surfaceProblem([{ type: 'namespace', name: 'functions', tools: [exec(['apply_patch', 'a_new_nested_tool']), fn('wait')] }], TURN_SURFACE)).toMatch(/a_new_nested_tool/);
    const other = functions(); other.tools[1] = { ...fn('wait'), type: 'custom' };
    expect(surfaceProblem([other], TURN_SURFACE)).toMatch(/another kind/);
    expect(surfaceProblem([functions(), functions()], TURN_SURFACE)).toBeTruthy(); // a namespace declared twice
  });

  it('a list that is not there is not an empty one', () => {
    expect(surfaceProblem([], TURN_SURFACE)).toMatch(/no readable tool list/);
    expect(surfaceProblem(undefined, TURN_SURFACE)).toMatch(/no readable tool list/);
  });

  it("the conversation session's own rule is its own: a new harmless tool passes there, and its list keeps the startup check's exec", () => {
    expect(surfaceProblem([functions(), collaboration()])).toBeUndefined();
    const noExec = functions(); noExec.tools.shift();
    expect(surfaceProblem([noExec, collaboration()])).toMatch(/functions\.exec/);
  });
});

describe('a call in a per-turn record', () => {
  it('any call is a stop, named by the tool and never by its arguments', () => {
    for (const made of [call('sleep', 'clock'), call('wait'), call('request_user_input_async'), execCall()]) {
      const problem = turnCallProblem(made.payload);
      expect(problem).toBeTruthy();
      expect(problem).not.toContain('what chat said');
    }
    expect(turnCallProblem(call('sleep', 'clock').payload)).toMatch(/clock\.sleep/);
    expect(turnCallProblem(execCall().payload)).toMatch(/exec/);
  });

  it('a helper agent call says so', () => {
    expect(turnCallProblem(call('spawn_agent', 'collaboration').payload)).toMatch(/helper agent \(collaboration\.spawn_agent\)/);
  });

  it('a message, a call result and the tool list are no call', () => {
    expect(turnCallProblem({ type: 'message', role: 'assistant', content: [] })).toBeUndefined();
    expect(turnCallProblem({ type: 'function_call_output', call_id: 'call_1', output: 'x' })).toBeUndefined();
    expect(turnCallProblem({ type: 'additional_tools', tools: [functions()] })).toBeUndefined();
  });
});

describe('the record judged whole', () => {
  it('a complete record with the measured list and no call vouches for the turn', () => {
    expect(judgeTurnRecord(turn(), REPLY)).toEqual({});
    expect(judgeTurnRecord(turn({ tools: [small()] }), REPLY)).toEqual({});
  });

  it('a reasoning row is a row the judge knows', () => {
    expect(judgeTurnRecord(turn({ rows: [row({ type: 'reasoning', summary: [] })] }), REPLY)).toEqual({});
  });

  describe('finding 1: a record is evidence only when it is complete for its own turn', () => {
    it('RED: a valid prefix with no completion vouches for nothing (the record was cut short at a row boundary)', () => {
      const cut = judgeTurnRecord(turn({ complete: false }), REPLY);
      expect(cut.stop).toMatchObject({ what: 'a record with no completion of its turn' });
      expect(cut.keepsRole).toBeFalsy();
      // The review's concrete state: only the identity row and a healthy tool list.
      expect(judgeTurnRecord(turn().slice(0, 3), REPLY).stop).toMatchObject({ what: 'a record with no completion of its turn' });
      expect(judgeTurnRecord(turn().slice(0, 1), REPLY).stop).toBeTruthy();
    });

    it('RED: a completion that names another turn is not this turn\'s completion', () => {
      const rows = turn();
      rows.at(-1)!.payload.turn_id = 'another-turn';
      expect(judgeTurnRecord(rows, REPLY).stop).toMatchObject({ what: 'a record with no completion of its turn' });
    });

    it('RED: a turn that was aborted, or a record with two turns, is not a completed turn', () => {
      const aborted = turn();
      aborted.at(-1)!.payload.type = 'turn_aborted';
      expect(judgeTurnRecord(aborted, REPLY).stop).toMatchObject({ what: 'a record with no completion of its turn' });
      const twice = [...turn(), { type: 'event_msg', payload: { type: 'task_started', turn_id: 'second' } }];
      expect(judgeTurnRecord(twice, REPLY).stop).toMatchObject({ what: 'a record of more than one turn' });
    });

    it('RED: the record must be of this answer: a completion carrying other words vouches for nothing', () => {
      expect(judgeTurnRecord(turn({}, '<Reply>something else</Reply>'), REPLY).stop).toMatchObject({ what: 'a record of another answer' });
      const stop = judgeTurnRecord(turn({}, '<Reply>what chat said</Reply>'), REPLY).stop!;
      expect(JSON.stringify(stop)).not.toContain('what chat said');
    });

    it('RED: a response row with an empty payload, an array payload or no kind cannot be classified, and is a stop', () => {
      for (const bad of [{ type: 'response_item', payload: {} }, { type: 'response_item', payload: [] }, { type: 'response_item', payload: { type: 7 } }, { type: 'response_item', payload: { type: '' } }]) {
        const judged = judgeTurnRecord(turn({ rows: [bad] }), REPLY);
        expect(judged.stop, JSON.stringify(bad)).toMatchObject({ what: 'a row that cannot be classified' });
        expect(judged.keepsRole).toBeFalsy();
      }
    });

    it('RED: a response row of a kind the judge never measured, and a row of an unknown kind, are stops too', () => {
      expect(judgeTurnRecord(turn({ rows: [row({ type: 'tool_use', name: 'x' })] }), REPLY).stop).toMatchObject({ what: 'a row that cannot be classified' });
      expect(judgeTurnRecord(turn({ rows: [{ type: 'a_new_row_kind', payload: {} }] }), REPLY).stop).toMatchObject({ what: 'a row that cannot be classified' });
      expect(judgeTurnRecord(turn({ rows: [{ type: 'event_msg', payload: [] }] }), REPLY).stop).toMatchObject({ what: 'a row that cannot be classified' });
    });
  });

  it('a record with no tool list vouches for nothing', () => {
    const rows = turn().filter((r) => r.payload.type !== 'additional_tools');
    expect(judgeTurnRecord(rows, REPLY).stop).toMatchObject({ what: 'no tool list in the record' });
    expect(judgeTurnRecord([], REPLY).stop).toBeTruthy();
  });

  it('a declared helper namespace, now or later in the record, means the lock failed: the role stops', () => {
    const judged = judgeTurnRecord(turn({ tools: [functions(), collaboration()] }), REPLY);
    expect(judged.stop).toMatchObject({ what: 'a declared tool' });
    expect(judged.keepsRole).toBeFalsy();
    const later = judgeTurnRecord(turn({ rows: [row({ type: 'additional_tools', tools: [functions(), clock()] })] }), REPLY);
    expect(later.stop).toMatchObject({ what: 'a declared tool' });
  });

  describe('finding 2: a call in an otherwise verified record drops that turn and keeps the role', () => {
    it('RED: the stop says the role is kept', () => {
      expect(judgeTurnRecord(turn({ rows: [call('sleep', 'clock'), row({ type: 'function_call_output', call_id: 'call_1', output: 'x' })] }), REPLY))
        .toMatchObject({ keepsRole: true, stop: { what: 'a tool call', call: 'clock.sleep' } });
      expect(judgeTurnRecord(turn({ rows: [call('spawn_agent', 'collaboration')] }), REPLY))
        .toMatchObject({ keepsRole: true, stop: { what: 'a helper agent call', call: 'collaboration.spawn_agent' } });
      expect(judgeTurnRecord(turn({ rows: [execCall(), row({ type: 'custom_tool_call_output', call_id: 'call_2', output: 'code-mode host is disabled' })] }), REPLY))
        .toMatchObject({ keepsRole: true, stop: { what: 'a tool call', call: 'exec' } });
    });

    it('a call in a record that is not otherwise verified is the check failing: the role is not kept', () => {
      expect(judgeTurnRecord(turn({ rows: [execCall()], complete: false }), REPLY)).toMatchObject({ stop: { what: 'a record with no completion of its turn' } });
      expect(judgeTurnRecord(turn({ rows: [execCall()], complete: false }), REPLY).keepsRole).toBeFalsy();
      expect(judgeTurnRecord(turn({ rows: [execCall()], tools: [functions(), collaboration()] }), REPLY).keepsRole).toBeFalsy();
    });

    it('a call result with no call before it is not a verified record', () => {
      expect(judgeTurnRecord(turn({ rows: [row({ type: 'function_call_output', call_id: 'orphan', output: 'x' })] }), REPLY).stop).toMatchObject({ what: 'a row that cannot be classified' });
    });
  });

  it('no stop ever carries an argument or any text of the turn', () => {
    const judged = judgeTurnRecord(turn({ rows: [execCall()] }), REPLY);
    expect(JSON.stringify(judged)).not.toContain('what chat said');
  });

  describe('finding 3: the call in a failed turn\'s record', () => {
    it('RED: a call is found in whatever rows there are, complete or not', () => {
      expect(callInTurnRecord(turn({ rows: [execCall()], complete: false }))).toMatchObject({ what: 'a tool call', call: 'exec' });
      expect(callInTurnRecord(turn({ rows: [call('spawn_agent', 'collaboration')] }))).toMatchObject({ what: 'a helper agent call' });
    });

    it('a failed turn with no call in its record is an ordinary failure', () => {
      expect(callInTurnRecord(turn({ complete: false }))).toBeUndefined();
      expect(callInTurnRecord([])).toBeUndefined();
    });
  });
});

describe("one turn's record, read and then deleted", () => {
  let home: string;
  let root: string;
  let began: number;
  const fresh = () => new CodexTurnRecord({ cwd: CWD, began }, root);
  const named = (threadId: string) => { const check = fresh(); check.note({ type: 'thread.started', thread_id: threadId }); return check; };
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'nakama-turn-record-'));
    root = join(home, '.codex', 'sessions');
    began = Date.now() - 50;
  });
  afterEach(async () => { await rm(home, { recursive: true, force: true }); });

  it('vouches for a turn whose own record is complete, and the record is gone afterwards', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
    expect(await named(threadId).verdict(REPLY)).toEqual({});
    expect(existsSync(file)).toBe(false);
  });

  it('finds the record in the folder of the day before or after, since a turn can cross midnight', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
    const tomorrow = codexSessionsDay(home, new Date(Date.now() + 86_400_000));
    await mkdir(tomorrow, { recursive: true });
    const moved = join(tomorrow, `rollout-moved-${threadId}.jsonl`);
    await writeFile(moved, codexTurnRows(CWD, REPLY, { threadId }).map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    await rm(file);
    expect(await named(threadId).verdict(REPLY)).toEqual({});
    expect(existsSync(moved)).toBe(false);
  });

  it('fails closed: no thread named, or no record by that name', async () => {
    expect((await fresh().verdict(REPLY)).stop).toMatchObject({ what: 'no record of the turn' });
    writeCodexTurn(home, CWD, REPLY);
    const other = await named('01a1d104-0000-7000-8000-000000000000').verdict(REPLY);
    expect(other.stop).toMatchObject({ what: 'no record of the turn' });
    expect(other.keepsRole).toBeFalsy();
    expect(other.recordLeft).toBeFalsy(); // nothing was found, so nothing was left
  });

  it('a thread name that is not one is never used to look for a file', async () => {
    for (const name of ['../../x', '', 'rollout-*']) expect((await named(name).verdict(REPLY)).stop).toMatchObject({ what: 'no record of the turn' });
  });

  it('a second thread named in one turn is a stop: one turn is one thread', async () => {
    const { threadId } = writeCodexTurn(home, CWD, REPLY);
    const check = named(threadId);
    check.note({ type: 'thread.started', thread_id: '01a1d104-0000-7000-8000-000000000000' });
    expect((await check.verdict(REPLY)).stop).toMatchObject({ what: 'a second thread in one turn' });
  });

  it('a call in the record is the stop, the role is kept, and the record is deleted', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY, { rows: [call('spawn_agent', 'collaboration')] });
    const verdict = await named(threadId).verdict(REPLY);
    expect(verdict).toMatchObject({ keepsRole: true, stop: { what: 'a helper agent call', call: 'collaboration.spawn_agent' } });
    expect(existsSync(file)).toBe(false);
  });

  it('RED (finding 1): a record cut short is a stop, and it is still deleted: it is this turn\'s own', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY, { complete: false });
    expect((await named(threadId).verdict(REPLY)).stop).toMatchObject({ what: 'a record with no completion of its turn' });
    expect(existsSync(file)).toBe(false);
  });

  describe('ruling 1: the one record just judged is deleted, under three checks, and nothing else ever is', () => {
    it('RED: a hand-made record beside the judged one survives, and so does every other file in the folder', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      const day = dirname(file);
      const handMade = join(day, 'rollout-2026-11-12T08-00-00-01a1d04c-8647-7c82-b8a4-00ff0ed695a8.jsonl');
      await writeFile(handMade, JSON.stringify({ type: 'session_meta', payload: { id: '01a1d04c-8647-7c82-b8a4-00ff0ed695a8', cwd: 'C:/the/users/own/project' } }) + '\n', 'utf8');
      const notes = join(day, 'notes.txt');
      await writeFile(notes, 'the user keeps this here', 'utf8');
      // Another Nakama turn's record, of another thread, in the same private folder.
      const sibling = writeCodexTurn(home, CWD, REPLY);
      expect(await named(threadId).verdict(REPLY)).toEqual({});
      expect(existsSync(file)).toBe(false);
      expect((await readdir(day)).sort()).toEqual([handMade, notes, sibling.file].map((p) => p.slice(day.length + 1)).sort());
    });

    it('RED: a record of this thread that ran in another folder is not this turn\'s: refused, kept, and counted as left', async () => {
      const { file, threadId } = writeCodexTurn(home, join(tmpdir(), 'somewhere-else'), REPLY);
      const verdict = await named(threadId).verdict(REPLY);
      expect(verdict.stop).toMatchObject({ what: 'no record of the turn' });
      expect(verdict.recordLeft).toBe(true);
      expect(existsSync(file)).toBe(true);
    });

    it('RED: a record whose first row names another thread is kept and counted as left', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      const rows = codexTurnRows(CWD, REPLY, { threadId: '01a1d104-0000-7000-8000-000000000000' });
      await writeFile(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      const verdict = await named(threadId).verdict(REPLY);
      expect(verdict.stop).toMatchObject({ what: 'no record of the turn' });
      expect(verdict.recordLeft).toBe(true);
      expect(existsSync(file)).toBe(true);
    });

    it('RED: a record that was there before this process started is not one it made: refused, kept, and counted as left', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      const late = new CodexTurnRecord({ cwd: CWD, began: Date.now() + 60_000 }, root); // "started" after the file was made
      late.note({ type: 'thread.started', thread_id: threadId });
      const verdict = await late.verdict(REPLY);
      expect(verdict.stop).toMatchObject({ what: 'no record of the turn' });
      expect(verdict.recordLeft).toBe(true);
      expect(existsSync(file)).toBe(true);
    });

    it('RED: two files for one thread: neither is trusted, neither is deleted, and it is counted', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      const twin = join(dirname(file), `rollout-twin-${threadId}.jsonl`);
      await writeFile(twin, codexTurnRows(CWD, REPLY, { threadId }).map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      const verdict = await named(threadId).verdict(REPLY);
      expect(verdict.stop).toMatchObject({ what: 'no record of the turn' });
      expect(verdict.recordLeft).toBe(true);
      expect(existsSync(file) && existsSync(twin)).toBe(true);
    });

    it('RED: an unreadable record is a refusal, and is still deleted when the three checks hold', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      const rows = codexTurnRows(CWD, REPLY, { threadId });
      await writeFile(file, `${JSON.stringify(rows[0])}\n${JSON.stringify(rows[1])}\n{not json\n`, 'utf8');
      const verdict = await named(threadId).verdict(REPLY);
      expect(verdict.stop).toMatchObject({ what: 'a record that cannot be read' });
      expect(verdict.keepsRole).toBeFalsy();
      expect(verdict.recordLeft).toBeFalsy();
      expect(existsSync(file)).toBe(false);
    });

    it('RED: a record whose first row cannot be read proves nothing about whose it is: refused, kept, counted', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      await writeFile(file, '{not json\n', 'utf8');
      const verdict = await named(threadId).verdict(REPLY);
      expect(verdict.stop).toMatchObject({ what: 'a record that cannot be read' });
      expect(verdict.recordLeft).toBe(true);
      expect(existsSync(file)).toBe(true);
    });

    it('the creation time is the file\'s own, not one that can be set afterwards', async () => {
      // A file's modified time moved into the future does not make an old record a new one.
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
      const future = new Date(Date.now() + 120_000);
      await utimes(file, future, future);
      const late = new CodexTurnRecord({ cwd: CWD, began: Date.now() + 60_000 }, root);
      late.note({ type: 'thread.started', thread_id: threadId });
      expect((await late.verdict(REPLY)).recordLeft).toBe(true);
      expect(existsSync(file)).toBe(true);
    });
  });

  describe('finding 3: a failed turn\'s record', () => {
    it('RED: a call in it is handed back, and the record is deleted', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY, { rows: [execCall()], complete: false });
      const evidence = await named(threadId).failed();
      expect(evidence.stop).toMatchObject({ what: 'a tool call', call: 'exec' });
      expect(existsSync(file)).toBe(false);
    });

    it('no call, no record, or no thread: an ordinary failure, with nothing to count', async () => {
      const { file, threadId } = writeCodexTurn(home, CWD, REPLY, { complete: false });
      expect((await named(threadId).failed()).stop).toBeUndefined();
      expect(existsSync(file)).toBe(false);
      expect(await fresh().failed()).toEqual({});
      expect((await named('01a1d104-0000-7000-8000-000000000000').failed()).stop).toBeUndefined();
    });

    it('it says whether the tool list it declared was the measured one', async () => {
      const good = writeCodexTurn(home, CWD, REPLY, { complete: false });
      expect((await named(good.threadId).failed()).surfaceOk).toBe(true);
      const bad = writeCodexTurn(home, CWD, REPLY, { complete: false, tools: [functions(), collaboration()] });
      expect((await named(bad.threadId).failed()).surfaceOk).toBeFalsy();
    });
  });
});

describe("the per-turn stream's first line", () => {
  const read = (item: Record<string, unknown>, type = 'item.completed') => codexProtocol.read({ type, item });

  it('a message, reasoning and the code runner\'s standing notice are no stop', () => {
    expect(read({ type: 'agent_message', text: 'hi' })).toEqual({ reply: 'hi' });
    expect(read({ type: 'reasoning', text: 'thinking' }).stop).toBeUndefined();
    expect(read({ type: 'error', message: 'Code Mode is unavailable because code-mode host is disabled.' }).stop).toBeUndefined();
  });

  it('any other item the stream reports stops the turn where it is, named by its kind', () => {
    for (const kind of ['collab_tool_call', 'mcp_tool_call', 'command_execution', 'file_change', 'web_search', 'todo_list', 'something_new']) {
      for (const type of ['item.started', 'item.updated', 'item.completed']) {
        const signal = read({ type: kind, text: '<Reply>what chat said</Reply>' }, type);
        expect(signal.stop, `${type} ${kind}`).toMatchObject({ what: 'a tool item in the stream', call: kind });
        expect(signal.reply).toBeUndefined();
        expect(JSON.stringify(signal)).not.toContain('what chat said');
      }
    }
  });

  it('the protocol offers the record check, per turn', () => {
    const check = codexProtocol.recordCheck?.({ cwd: tmpdir(), began: Date.now(), env: {} });
    expect(typeof check?.verdict).toBe('function');
    expect(typeof check?.failed).toBe('function');
    expect(typeof check?.note).toBe('function');
  });
});

// The ruling on the fix's first reading: Codex prints a thread id, never a path, so
// the sessions folder is the one under the Codex home the launch used, resolved as the launch resolves it.
describe('the sessions folder is the one under the Codex home the launch used, never a fixed path', () => {
  let home: string;
  let other: string;
  const began = Date.now() - 50;
  const homeOf = (dir: string) => ({ USERPROFILE: dir, HOME: dir });
  const judgedWith = async (env: NodeJS.ProcessEnv, threadId: string) => {
    const check = codexProtocol.recordCheck!({ cwd: CWD, began, env });
    check.note({ type: 'thread.started', thread_id: threadId });
    return check.verdict(REPLY);
  };
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'nakama-turn-record-home-'));
    other = await mkdtemp(join(tmpdir(), 'nakama-turn-record-other-'));
  });
  afterEach(async () => { await rm(home, { recursive: true, force: true }); await rm(other, { recursive: true, force: true }); });

  it('RED: the folder is read from the environment the launch was given', () => {
    expect(codexSessionsRoot({ ...homeOf(other), CODEX_HOME: join(home, 'codex-home') })).toBe(join(home, 'codex-home', 'sessions'));
    expect(codexSessionsRoot(homeOf(home))).toBe(join(home, '.codex', 'sessions'));
  });

  it('RED: with no Codex home set, the record is found under the launch\'s own home folder, and deleted there', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
    expect(await judgedWith(homeOf(home), threadId)).toEqual({});
    expect(existsSync(file)).toBe(false);
  });

  it('RED: a Codex home the launch was given wins over the home folder', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
    expect(await judgedWith({ ...homeOf(other), CODEX_HOME: join(home, '.codex') }, threadId)).toEqual({});
    expect(existsSync(file)).toBe(false);
  });

  it('a record under a home the launch did not use is never looked at, and never deleted', async () => {
    const { file, threadId } = writeCodexTurn(home, CWD, REPLY);
    const verdict = await judgedWith(homeOf(other), threadId);
    expect(verdict.stop).toMatchObject({ what: 'no record of the turn' });
    expect(verdict.recordLeft).toBeFalsy();
    expect(existsSync(file)).toBe(true);
  });
});
