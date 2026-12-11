import { readFileSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The module's two gates on the live 2.1.322 stream (a probe, 2026-11-11): `readiness` and
 * `chatInputPending`. After a one-line answer the CLI repaints a few cells and never a fresh input box,
 * so both gates stayed shut and the next spoken turn was refused. The CLI's own record says when a turn
 * ended; the module reads it and lets it retire a stale running footer and settle the turn. Where the
 * record says nothing, or says the turn is open, the screen's word stands as before.
 */
interface Turn { runningPaintEnd: number; replyPaintAt: number; turnEnd: number }
const live = JSON.parse(readFileSync(fileURLToPath(new URL(
  '../cli/pty/__fixtures__/claude-v2.1.322-short-answer-prompt-row-repaint.live.json', import.meta.url)), 'utf8')) as
  { cols: number; buffer: string; chunkEnds: number[]; turns: Turn[] };
const [first, second] = live.turns as [Turn, Turn];

const pty = vi.hoisted(() => ({ emit: (_chunk: string) => {}, cwd: '', writes: [] as string[] }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: (options: { cwd: string }) => {
  pty.cwd = options.cwd;
  let exit = (_: { exitCode: number }) => {};
  return { pid: 77, pty: { cols: 120 }, resize() {}, write(data: string) { pty.writes.push(data); }, kill() { exit({ exitCode: 0 }); },
    onData(listener: (chunk: string) => void) { pty.emit = listener; return () => {}; },
    onExit(listener: typeof exit) { exit = listener; return () => {}; } };
} }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/providers/registry.js', async (original) => ({ ...(await original<typeof import('../cli/providers/registry.js')>()), prepareLaunch: async () => ({ locked: true }) }));
import { PersonaModule } from './module.js';
import { defaultPersonaConfig } from './defaults.js';
import { EventBus } from '../core/eventBus.js';
import { ClaudeInputReceipt } from '../cli/pty/inputReceipt.js';
import { SUBMIT_CONFIRM_WAIT_MS } from '../cli/pty/inject.js';
import { CLI_RUNNING_DETAIL, inputBlock } from '../cli/pty/readiness.js';
import { bracketedPaste } from '../cli/pty/inject.js';
import { CliPool } from '../avatar/cliPool.js';
import type { PersonaConfig } from './types.js';

let root: string;
let mod: PersonaModule;
let receipt: ClaudeInputReceipt;
let fed = 0;
let persona: PersonaConfig;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-turn-record-gates-'));
  persona = defaultPersonaConfig('tovar', 'Tovar', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  persona.cli = { ...persona.cli, env: { CLAUDE_CONFIG_DIR: join(root, 'config') } };
  mod = new PersonaModule({ bus: new EventBus(), cwd: join(root, 'working'), sessionsDir: join(root, 'sessions'), persona });
  await mod.start();
  receipt = mod.observeInput().receipt as ClaudeInputReceipt;
  await mkdir(dirname(receipt.file), { recursive: true });
  fed = 0;
  pty.writes.length = 0;
});
afterEach(async () => {
  vi.useRealTimers();
  await mod.stopAndWait();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** Feed the live bytes up to an offset. */
function feed(upTo: number) { pty.emit(live.buffer.slice(fed, upTo)); fed = upTo; }
/** Where a turn's reply block ends, as the decoder reports it to the dispatcher. */
const replyEnd = (turn: Turn) => live.buffer.indexOf('End', live.buffer.indexOf('🎤 Reply:', turn.replyPaintAt)) + 3;

const session = () => receipt.file.match(/([\da-f-]{36})\.jsonl$/)![1];
const line = (r: object) => JSON.stringify({ sessionId: session(), cwd: pty.cwd, ...r }) + '\n';
/** Beside each prompt a live record holds the tool list of its request (empty under the lock) and the request
 *  itself; a locked Claude terminal role's reply is released only on them. */
let requests = 0;
const vouched = () => line({ type: 'api-request-shape', shapeHash: 'h1', shape: { system: [], tools: [] } }) + line({ type: 'api-request', id: `q${++requests}`, shapeHash: 'h1', params: {} });
const prompt = (text: string) => line({ type: 'user', message: { role: 'user', content: text } }) + vouched();
const answer = (text: string) => line({ type: 'assistant', requestRef: `q${requests}`, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] } });
const turnDuration = () => line({ type: 'system', subtype: 'turn_duration', durationMs: 1100, isMeta: false });
/** The CLI writes to its record; the module's next read sees it. */
async function recorded(...lines: string[]) { await appendFile(receipt.file, lines.join('')); await receipt.refresh(); }

/** A line going in the way the injector sends it: marked and pasted, then marked and entered. */
function send(text: string) {
  mod.markChatInput(); mod.write(bracketedPaste(text));
  mod.markChatInput(); mod.write('\r');
}

/** One live turn the way the pool drives it: the line sent, the submit painted, the reply painted and marked. */
async function turn(n: Turn, question: string, reply: string, record = true) {
  send(question);
  feed(n.runningPaintEnd);
  if (record) await recorded(prompt(question));
  feed(n.replyPaintAt);
  const running = { readiness: mod.readiness, pending: mod.chatInputPending };
  feed(n.turnEnd);
  mod.markChatInput(replyEnd(n));
  if (record) await recorded(answer(reply), turnDuration());
  return running;
}

describe('live 2.1.322, the record read: a one-line answer leaves the CLI ready for the next turn', () => {
  it('RED before the cure: ready and settled after turn 1 (prompt row, rule and footer repainted)', async () => {
    await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(false);
  });

  it('RED before the cure: ready and settled after turn 2 (the footer overwritten in place, no box painted)', async () => {
    await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    await turn(second, 'Is fire cold?', '🎤 Reply: No, hot 🎤 End');
    feed(live.buffer.length);
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(false);
  });

  it('while each turn runs it reads running and unsettled, record and all', async () => {
    const one = await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    const two = await turn(second, 'Is fire cold?', '🎤 Reply: No, hot 🎤 End');
    for (const during of [one, two]) {
      expect(during.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
      expect(during.pending).toBe(true);
    }
  });

  it('the module reads the record by itself: no caller has to ask', async () => {
    await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    send('Is fire cold?');
    feed(second.runningPaintEnd);
    await appendFile(receipt.file, prompt('Is fire cold?'));
    feed(second.turnEnd);
    mod.markChatInput(replyEnd(second));
    await appendFile(receipt.file, answer('🎤 Reply: No, hot 🎤 End') + turnDuration());
    await vi.waitFor(() => { expect(mod.readiness).toEqual({ state: 'ready' }); expect(mod.chatInputPending).toBe(false); }, { timeout: 15_000, interval: 20 }); // a ceiling: the record read is the condition
  });
});

describe('where the record cannot speak, the screen decides as before', () => {
  it('no record written: turn 2\'s end still reads running and unsettled', async () => {
    await turn(first, 'Is water wet?', '', false);
    await turn(second, 'Is fire cold?', '', false);
    await receipt.refresh();
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
    expect(mod.chatInputPending).toBe(true);
  });

  it('the answer painted but its turn not yet ended on the record: still running and unsettled, then both open', async () => {
    await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    send('Is fire cold?');
    feed(second.runningPaintEnd);
    await recorded(prompt('Is fire cold?'));
    feed(second.turnEnd);
    mod.markChatInput(replyEnd(second));
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
    expect(mod.chatInputPending).toBe(true);
    await recorded(answer('🎤 Reply: No, hot 🎤 End')); // the answer's end_turn is not the turn's end
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
    expect(mod.chatInputPending).toBe(true);
    await recorded(turnDuration());
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(false);
  });

  it('a record that can no longer be trusted is not believed', async () => {
    await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    await turn(second, 'Is fire cold?', '🎤 Reply: No, hot 🎤 End');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(receipt.file, '');
    await receipt.refresh();
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
  });
});

describe('a line on its way is not mistaken for the turn before it', () => {
  /** The live paint of turn 2's submit (the echo of "Is fire cold?", the spinner, the box, the running footer). */
  const submitPaint = live.buffer.slice(live.chunkEnds[live.chunkEnds.indexOf(second.runningPaintEnd) - 1]!, second.runningPaintEnd);
  /** The live paint of the same line typed into the box, before its Enter. */
  const typedPaint = live.buffer.slice(live.chunkEnds.find((e) => e > second.replyPaintAt - 1500 && live.buffer.slice(e, e + 60).includes('fire'))!)
    .split('\x1b]0;')[0]!;
  const past = (ms: number) => vi.setSystemTime(Date.now() + ms);

  beforeEach(async () => {
    await turn(first, 'Is water wet?', '🎤 Reply: Depends on definition 🎤 End');
    await turn(second, 'Is fire cold?', '🎤 Reply: No, hot 🎤 End');
    feed(live.buffer.length);
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(false);
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  it('fixture sanity: the submit paint holds the echo and a running footer; the typed paint holds neither box nor footer', () => {
    expect(submitPaint).toContain('fire');
    expect(submitPaint).toMatch(/esc.{0,12}to.{0,12}interrupt/);
    expect(typedPaint).toContain('fire');
    expect(typedPaint).not.toMatch(/esc|─/);
  });

  it('the paste may go in: the stale running footer does not refuse our own line before its Enter', () => {
    mod.markChatInput(); mod.write(bracketedPaste('Is fire cold?'));
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(true);
  });

  it('seen on a live run: right after its own Enter, before the CLI has painted anything, the injector is not refused by the footer of the turn before', () => {
    send('Is fire cold?');
    // Measured live: the injector asks 82 ms after the Enter. The only running footer in the stream is older than the line.
    expect(inputBlock(mod, 'Is fire cold?')).toBeUndefined();
    expect(mod.chatInputPending).toBe(true); // ...while every other submit stays fenced
  });

  it('after the Enter the turn is unsettled until ITS prompt is recorded and ended', async () => {
    send('Is fire cold?');
    pty.emit(submitPaint);
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL }); // its own footer
    expect(mod.chatInputPending).toBe(true); // the record still holds only the turn before
    await recorded(prompt('Is fire cold?'));
    expect(mod.chatInputPending).toBe(true);
    await recorded(answer('🎤 Reply: No, hot 🎤 End'), turnDuration());
    expect(mod.chatInputPending).toBe(false);
    expect(mod.readiness).toEqual({ state: 'ready' });
  });

  it('RED (review, must-fix): a running line whose record is late is never settled by age, and the next turn is not written into it', async () => {
    send('Is fire cold?');
    pty.emit(submitPaint); // the CLI took the line: it is running, its footer says so
    past(SUBMIT_CONFIRM_WAIT_MS + 1); // ...but its prompt has still not reached the record
    await receipt.refresh();
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
    expect(mod.chatInputPending).toBe(true);

    const pool = new CliPool({ bus: new EventBus(), sessionsDir: join(root, 'sessions'), personasDir: root,
      activePersona: () => ({ ...persona, avatar: { ...persona.avatar, enabled: true } }), createModule: () => mod });
    pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 1_000 });
    pty.writes.length = 0;
    const next = await pool.submit('conversation', 'What is two plus two?');
    expect(next.ok).toBe(false);
    expect(next.error).toMatch(/not ready/);
    expect(pty.writes).toEqual([]); // nothing was typed into the running turn

    past(60_000); // however long it takes
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
    expect(mod.chatInputPending).toBe(true);
    await recorded(prompt('Is fire cold?')); // the record catches up: the turn is open on it
    expect(mod.readiness).toMatchObject({ state: 'starting', detail: CLI_RUNNING_DETAIL });
    expect(mod.chatInputPending).toBe(true);
    await recorded(answer('🎤 Reply: No, hot 🎤 End'), turnDuration());
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(false);
  });

  it('RED (review): a line still sitting in the box (its Enter swallowed) is not a dropped line, at any age', () => {
    send('Is fire cold?');
    pty.emit(typedPaint); // the text was typed into the box; no turn started
    past(SUBMIT_CONFIRM_WAIT_MS + 60_000);
    expect(mod.chatInputPending).toBe(true); // the turn gate stays shut: no other line is written over it
  });

  it('a line the CLI dropped whole (nothing of it painted, no turn started) recovers once its submit can no longer be confirmed', () => {
    send('Is fire cold?');
    past(SUBMIT_CONFIRM_WAIT_MS - 1);
    expect(mod.chatInputPending).toBe(true);
    past(2);
    expect(mod.chatInputPending).toBe(false);
    expect(mod.readiness).toEqual({ state: 'ready' });
  });

  it('a reply that timed out settles when its turn ends on the record', async () => {
    send('Is fire cold?');
    pty.emit(submitPaint);
    await recorded(prompt('Is fire cold?'));
    past(45_000);
    mod.markChatInput(); // the pool's timeout mark: no line follows it
    expect(mod.chatInputPending).toBe(true); // the turn is still open on the record
    await recorded(answer('🎤 Reply: No, hot 🎤 End'), turnDuration());
    expect(mod.chatInputPending).toBe(false);
  });
});
