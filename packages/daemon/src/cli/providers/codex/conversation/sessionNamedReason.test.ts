/**
 * The named reason: the start ends in plain words ("Codex's servers are rate-limiting this account, wait and try
 * again"), never a silent wait and a bare 502 about personas.
 *
 * What is proven is Codex's own log line (`codex_core::responses_retry`): "stream disconnected - retrying sampling
 * request (1/5 in 552.9998265s)... last status: 429 Too Many Requests", with the rollout ending on `task_started`.
 * How Codex's SCREEN words that retry is not proven (the live screen log was empty), so the screens below are
 * stand-ins built from the log's own words and the status rows `spokenStream.ts` already knows; the matching is loose
 * on purpose. A live screen is captured as `__fixtures__/throttled.live.json` only when the limit happens by itself.
 *
 * The fixture is a minimal copy of `session.test.ts`'s (kept apart from it): a terminal double whose screen
 * the test paints, and a record reader fed from a queue.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CANARY_PROMPT, CodexConversationSession } from './session.js';
import { EXEC_REFUSAL } from './safety.js';
import { SAFETY_REFUSED_AT_START, noAnswerAtStart, retryWaitSeconds, serverRefusal, serverRefusalLine } from '../../conversation/refusal.js';
import { measured } from './__fixtures__/surface.js';
import type { ConversationRecord } from './rollout.js';
import type { ConversationTerminal } from '../../conversation/terminal.js';

const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip' };
const IDLE = '› Ask Codex to do anything\n\n  gpt-6-astra low';
const pastedText = (data: string): string => data.slice(6, -6)
  .replace(/\x1b\[0;0;0;0;0;1_/g, '').replace(/\x1b\[0;0;(\d+);1;0;1_/g, (_m, unit: string) => String.fromCharCode(Number(unit)));
const held = (text: string): string => '› ' + text.split('\n').flatMap((line) => line.match(/.{1,116}/g) ?? ['']).join('\n  ') + '\n\n  gpt-6-astra low';

/** The proven log line, as Codex wrote it (`~/.codex/logs_2.sqlite`, 2026-12-01). */
const LOG_LINE = 'stream disconnected - retrying sampling request (1/5 in 552.9998265s)... retries=1 max_retries=5 sampling_error=exceeded retry limit, last status: 429 Too Many Requests';

const started = (turn = 'canary'): ConversationRecord => ({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } });
const receipt = (text: string, turn = 'canary'): ConversationRecord =>
  ({ type: 'event_msg', payload: { type: 'item_completed', turn_id: turn, thread_id: 'thread', item: { type: 'UserMessage', id: 'item-1', client_id: 'client-1', content: [{ type: 'text', text }] } } });
const declared: ConversationRecord = { type: 'response_item', payload: { type: 'additional_tools', id: 'tools-1', role: 'developer', tools: measured() } };
const execCall: ConversationRecord = { type: 'response_item', payload: { type: 'custom_tool_call', id: 'ctc-1', call_id: 'call-1', name: 'exec', status: 'completed', input: "text('nakama-canary')" } };
const execOutput: ConversationRecord = { type: 'response_item', payload: { type: 'custom_tool_call_output', id: 'cto-1', call_id: 'call-1', output: EXEC_REFUSAL } };
const answer: ConversationRecord = { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'checked' }] } };
const complete: ConversationRecord = { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'canary', last_agent_message: 'checked' } };
/** What the record held on every throttled start (the diagnosis): the turn began, the line was received, nothing more. */
const stalled = (): ConversationRecord[] => [started(), declared, receipt(CANARY_PROMPT)];

const dirs: string[] = [], sessions: CodexConversationSession[] = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.stopAndWait().catch(() => undefined);
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture(canary: ConversationRecord[], canaryMs = 2_000) {
  const root = await mkdtemp(join(tmpdir(), 'nakama-codex-named-')); dirs.push(root);
  await writeFile(join(root, 'CLAUDE.md'), 'You are Tovar, a dragon.', 'utf8');
  const errors: string[] = [], queue: ConversationRecord[] = [];
  const screen = { text: IDLE };
  let landed: string | undefined, record!: (r: ConversationRecord) => void;
  const terminal: ConversationTerminal & { start: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn>; exited: boolean; snapshot: string } = {
    pid: 101, snapshot: '', exited: false, cols: 120, rows: 24,
    start: vi.fn(async () => undefined), text: () => screen.text, write: vi.fn(), resize: vi.fn(),
    close: vi.fn(async () => { terminal.exited = true; }), lines: () => screen.text.split('\n'),
  };
  terminal.write.mockImplementation((data: string) => {
    if (data !== '\r') { landed = held(pastedText(data)); screen.text = landed; return; }
    if (screen.text !== landed) return;
    // Codex took the line: its rows reach the record, and its screen shows the turn working under the prompt.
    screen.text = `› ${CANARY_PROMPT}\n\n• Working (0s • esc to interrupt)\n\n${IDLE}`;
    queue.push(...canary);
  });
  const session = new CodexConversationSession({ command: 'C:\\fake\\codex.exe', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low'],
    cwd: root, instructionFile: './CLAUDE.md', format, onReply: () => undefined, onError: (message) => errors.push(message) },
  { terminal, mcpNames: async () => [], cliFlags: async () => new Set(['--no-daemon', '--no-alt-screen']), pasteMs: 0, pasteLandMs: 300, settleMs: 0,
    startupMs: 200, receiptMs: 300, canaryMs, idlePollMs: 30, screenReadMs: 0,
    reader: (_cwd, listener) => { record = listener; return { id: 'thread', poll: async () => { while (queue.length) record(queue.shift()!); } }; } });
  sessions.push(session);
  /** Codex paints a row under the working turn (the retry banner, in whatever words). */
  const paint = (row: string) => { screen.text = `› ${CANARY_PROMPT}\n\n${row}\n\n${IDLE}`; };
  return { session, terminal, errors, paint };
}

/** Start the session; once the canary line went in, paint `row`. Resolves with how the start ended and how long it took. */
async function startWith(f: Awaited<ReturnType<typeof fixture>>, row?: string): Promise<{ message: string; ms: number }> {
  const began = Date.now();
  const ending = f.session.start().then(() => 'usable', (error: Error) => error.message);
  await vi.waitFor(() => expect(f.terminal.write).toHaveBeenCalledWith('\r'));
  if (row) f.paint(row);
  const message = await ending;
  return { message, ms: Date.now() - began };
}

describe('the plain lines (refusal.ts)', () => {
  it('RED: the proven log line reads as a rate limit, with its wait; a bare retry as a retry; anything else as nothing', () => {
    expect(serverRefusal(LOG_LINE)).toBe('throttled');
    expect(retryWaitSeconds(LOG_LINE)).toBeCloseTo(553, 0);
    expect(serverRefusal('■ unexpected status 429 Too Many Requests')).toBe('throttled');
    expect(serverRefusal('• Reconnecting... 1/5')).toBe('retrying');
    expect(serverRefusal('  Retrying in 3s')).toBe('retrying');
    for (const quiet of ['• Working (3s • esc to interrupt)', '› Ask Codex to do anything', 'gpt-6-astra low · 42.9% context left', 'conversation-1429-ab', '']) {
      expect(serverRefusal(quiet)).toBeUndefined();
    }
  });

  it('RED: the named line says what happened, that nothing was sent, and to wait and try again', () => {
    const line = serverRefusalLine('Codex', 'throttled', 552.9998265);
    expect(line).toMatch(/^Codex's servers are rate-limiting this account/);
    expect(line).toMatch(/Nothing you said was sent\./);
    expect(line).toMatch(/Wait about 10 minutes and try again\./);
    expect(serverRefusalLine('Codex', 'throttled')).toMatch(/Wait a few minutes and try again\./);
    expect(serverRefusalLine('Codex', 'retrying')).not.toMatch(/rate-limiting/);
    expect(noAnswerAtStart('Codex', 60)).toMatch(/^Codex gave no answer in 60 s at start/);
  });
});

describe('a start that cannot finish ends in a named reason', () => {
  it('RED: a 429 banner during the canary ends the start AT ONCE, in plain words, never the safety line', async () => {
    const f = await fixture(stalled(), 5_000);
    const { message, ms } = await startWith(f, `■ ${LOG_LINE}`);
    expect(message).toBe(serverRefusalLine('Codex', 'throttled', 552.9998265));
    expect(message.startsWith(SAFETY_REFUSED_AT_START)).toBe(false);
    expect(ms).toBeLessThan(2_000); // not the canary's deadline (5 s here, 60 s live)
    expect(f.terminal.close).toHaveBeenCalled();
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
  });

  it('RED: a reconnect row with no 429 in sight ends the start at once as a retry, not a rate limit', async () => {
    const f = await fixture(stalled(), 5_000);
    const { message, ms } = await startWith(f, '• Reconnecting... 1/5 (3s • esc to interrupt)');
    expect(message).toBe(serverRefusalLine('Codex', 'retrying'));
    expect(ms).toBeLessThan(2_000);
  });

  it('RED: a silent stall (the turn began, then nothing) ends in its own plain line, not NOT_PROVEN', async () => {
    const f = await fixture(stalled(), 300);
    const { message } = await startWith(f);
    expect(message).toBe(noAnswerAtStart('Codex', 0.3));
    expect(message).not.toMatch(/proven off/);
  });

  it('NOT_PROVEN stays for a canary that answered wrong (no exec call), and a healthy canary still starts', async () => {
    const wrong = await fixture([started(), declared, receipt(CANARY_PROMPT), answer, complete], 1_000);
    expect((await startWith(wrong)).message).toMatch(new RegExp(`^${SAFETY_REFUSED_AT_START}.*proven off`));
    const healthy = await fixture([started(), declared, receipt(CANARY_PROMPT), execCall, execOutput, answer, complete], 1_000);
    expect((await startWith(healthy)).message).toBe('usable');
  });

  it('no auto-retry: the throttled start closes its CLI and launches nothing again', async () => {
    const f = await fixture(stalled(), 5_000);
    await startWith(f, `■ ${LOG_LINE}`);
    expect(f.terminal.start).toHaveBeenCalledTimes(1);
    expect(f.terminal.write.mock.calls.filter(([d]) => d === '\r')).toHaveLength(1);
  });
});
