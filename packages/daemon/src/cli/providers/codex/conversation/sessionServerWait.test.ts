/**
 * The warm-up's server wait: a turn whose Codex is inside its servers' 429 retry
 * wait says so to whoever waits on it (`serverWait`), from Codex's own screen only, and the session is never ended
 * for it. The rows are the measured ones (serverWait.test.ts). The fixture is `sessionNamedReason.test.ts`'s: a terminal
 * double whose screen the test paints, and a record reader fed from a queue.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CANARY_PROMPT, CodexConversationSession } from './session.js';
import { EXEC_REFUSAL } from './safety.js';
import { serverBusyLine } from '../../conversation/refusal.js';
import { measured } from './__fixtures__/surface.js';
import type { ConversationRecord } from './rollout.js';
import type { ConversationTerminal } from '../../conversation/terminal.js';

const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip' };
const IDLE = '› Ask Codex to do anything\n\n  gpt-6-astra low';
const pastedText = (data: string): string => data.slice(6, -6)
  .replace(/\x1b\[0;0;0;0;0;1_/g, '').replace(/\x1b\[0;0;(\d+);1;0;1_/g, (_m, unit: string) => String.fromCharCode(Number(unit)));
const held = (text: string): string => '› ' + text.split('\n').flatMap((line) => line.match(/.{1,116}/g) ?? ['']).join('\n  ') + '\n\n  gpt-6-astra low';

const started = (turn: string): ConversationRecord => ({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } });
const receipt = (text: string, turn: string): ConversationRecord =>
  ({ type: 'event_msg', payload: { type: 'item_completed', turn_id: turn, thread_id: 'thread', item: { type: 'UserMessage', id: `item-${turn}`, client_id: `client-${turn}`, content: [{ type: 'text', text }] } } });
const declared: ConversationRecord = { type: 'response_item', payload: { type: 'additional_tools', id: 'tools-1', role: 'developer', tools: measured() } };
const execCall: ConversationRecord = { type: 'response_item', payload: { type: 'custom_tool_call', id: 'ctc-1', call_id: 'call-1', name: 'exec', status: 'completed', input: "text('nakama-canary')" } };
const execOutput: ConversationRecord = { type: 'response_item', payload: { type: 'custom_tool_call_output', id: 'cto-1', call_id: 'call-1', output: EXEC_REFUSAL } };
const answer = (text: string): ConversationRecord => ({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text }] } });
const complete = (turn: string, text: string): ConversationRecord => ({ type: 'event_msg', payload: { type: 'task_complete', turn_id: turn, last_agent_message: text } });
const canary = (): ConversationRecord[] => [started('canary'), declared, receipt(CANARY_PROMPT, 'canary'), execCall, execOutput, answer('checked'), complete('canary', 'checked')];

const RETRY = (n: number) => [`Server is busy, reconnecting ${n}/5 (${n * 20}s • esc to interrupt)`, `  └ Exceeded retry limit, last status: 429 Too Many Requests, request id: mock-${n}`];
const GAVE_UP = ['■ exceeded retry limit, last status: 429 Too Many Requests, request id: mock-11'];

const dirs: string[] = [], sessions: CodexConversationSession[] = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.stopAndWait().catch(() => undefined);
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-codex-wait-')); dirs.push(root);
  await writeFile(join(root, 'CLAUDE.md'), 'You are Tovar, a dragon.', 'utf8');
  const errors: string[] = [], replies: string[] = [], queue: ConversationRecord[] = [];
  /** What each Enter brings to the record: the canary's rows first, then one list per turn. */
  const entered: ConversationRecord[][] = [canary()];
  const screen = { text: IDLE };
  let landed: string | undefined, record!: (r: ConversationRecord) => void, line = '';
  const terminal: ConversationTerminal & { start: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn>; exited: boolean; snapshot: string } = {
    pid: 101, snapshot: '', exited: false, cols: 120, rows: 24,
    start: vi.fn(async () => undefined), text: () => screen.text, write: vi.fn(), resize: vi.fn(),
    close: vi.fn(async () => { terminal.exited = true; }), lines: () => screen.text.split('\n'),
  };
  terminal.write.mockImplementation((data: string) => {
    if (data !== '\r') { line = pastedText(data); landed = held(line); screen.text = landed; return; }
    if (screen.text !== landed) return;
    screen.text = `› ${line}\n\nWorking (0s • esc to interrupt)\n${IDLE}`;
    queue.push(...(entered.shift() ?? []));
  });
  const session = new CodexConversationSession({ command: 'C:\\fake\\codex.exe', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low'],
    cwd: root, instructionFile: './CLAUDE.md', format, onReply: (text) => replies.push(text), onError: (message) => errors.push(message) },
  { terminal, mcpNames: async () => [], cliFlags: async () => new Set(['--no-daemon', '--no-alt-screen']), pasteMs: 0, pasteLandMs: 300, settleMs: 0,
    startupMs: 200, receiptMs: 1_000, canaryMs: 1_000, idlePollMs: 30, screenReadMs: 0,
    reader: (_cwd, listener) => { record = listener; return { id: 'thread', poll: async () => { while (queue.length) record(queue.shift()!); } }; } });
  sessions.push(session);
  await session.start();
  screen.text = IDLE;
  /** Codex paints rows directly above its composer, under the turn's prompt. */
  const paint = (rows: string[]) => { screen.text = `› ${line}\n\n${rows.join('\n')}\n${IDLE}`; };
  /** Say one line; resolves once the record holds its receipt. */
  const say = async (text: string, id: string) => { entered.push([started(id), receipt(text, id)]); await session.submit(text); };
  const finish = (id: string, text: string) => queue.push(answer(text), complete(id, text));
  return { session, terminal, errors, replies, paint, say, finish };
}

describe('serverWait: Codex inside a 429 retry wait, read off its own screen', () => {
  it('RED: a turn whose screen shows the retry rows says so, with the try, the count and the plain line', async () => {
    const f = await fixture();
    await f.say('Hello there', 't1');
    expect(f.session.serverWait).toBeUndefined();
    const before = Date.now();
    f.paint(RETRY(1));
    await vi.waitFor(() => expect(f.session.serverWait).toMatchObject({ attempt: 1, of: 5, line: serverBusyLine('Codex') }));
    expect(f.session.serverWait!.since).toBeGreaterThanOrEqual(before);
    expect(f.session.serverWait!.gaveUp).toBeFalsy();
  });

  it('RED: the wait is remembered between tries (the row reads "Working" again), and a new try renews it', async () => {
    const f = await fixture();
    await f.say('Hello there', 't1');
    f.paint(RETRY(1));
    await vi.waitFor(() => expect(f.session.serverWait?.attempt).toBe(1));
    const first = f.session.serverWait!.since;
    f.paint(['Working (21s • esc to interrupt)']);
    await new Promise((r) => setTimeout(r, 400));
    expect(f.session.serverWait?.attempt).toBe(1);
    expect(f.session.serverWait!.since).toBe(first);
    f.paint(RETRY(2));
    await vi.waitFor(() => expect(f.session.serverWait?.attempt).toBe(2));
    expect(f.session.serverWait!.since).toBeGreaterThanOrEqual(first);
  });

  it('RED: Codex giving up after its tries marks the wait given up, and ends nothing itself', async () => {
    const f = await fixture();
    await f.say('Hello there', 't1');
    f.paint(RETRY(5));
    await vi.waitFor(() => expect(f.session.serverWait?.attempt).toBe(5));
    f.paint(GAVE_UP);
    await vi.waitFor(() => expect(f.session.serverWait?.gaveUp).toBe(true));
    expect(f.errors).toEqual([]);
    expect(f.terminal.close).not.toHaveBeenCalled();
  });

  it('a give-up row with no retry seen in this turn is not read (a row left over from an earlier turn)', async () => {
    const f = await fixture();
    await f.say('Hello there', 't1');
    f.paint(GAVE_UP);
    await new Promise((r) => setTimeout(r, 400));
    expect(f.session.serverWait).toBeUndefined();
  });

  it('the wait belongs to its turn: an answer ends it, and the next turn starts with none', async () => {
    const f = await fixture();
    await f.say('Hello there', 't1');
    f.paint(RETRY(1));
    await vi.waitFor(() => expect(f.session.serverWait).toBeDefined());
    f.paint(['• Hi!']);
    f.finish('t1', 'Hi!');
    await vi.waitFor(() => expect(f.replies).toEqual(['Hi!']));
    expect(f.session.serverWait).toBeUndefined();
    await f.say('Again', 't2');
    expect(f.session.serverWait).toBeUndefined();
  });
});
