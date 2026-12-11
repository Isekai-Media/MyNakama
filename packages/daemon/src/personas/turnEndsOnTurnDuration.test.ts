import { readFileSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A Claude turn ends only on the record's `system` / `turn_duration` row, never on an `assistant` row's
 * `stop_reason: end_turn`. The rule is the conversation prototype's (`lib/claude-native.mjs`: "Each block can
 * carry end_turn, including thinking before the text block. Only the matching native turn_duration record ends
 * the complete turn.") and the desktop shell's (`claudeActivity.ts`: "assistant end_turn are NOT completion").
 *
 * The record rows below have the shape of a live Claude Code 2.1.322 role turn that thought before it answered
 * (a scratch probe, 2026-11-11, `--effort high`): one `user` row; one `assistant` row holding only a
 * `thinking` block, ALREADY carrying `stop_reason: end_turn`; 568 ms later a second `assistant` row of the same
 * message id holding the `text` block, also `end_turn`; an `attachment` row; then `system` / `turn_duration`.
 * Each row's parent is the row before it. Only the shape is live: every text here is made up.
 *
 * The screen bytes are the live 2.1.322 short-answer fixture's, as in `turnEndedOnRecord.test.ts`.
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
import { CLI_RUNNING_DETAIL } from '../cli/pty/readiness.js';
import { bracketedPaste } from '../cli/pty/inject.js';
import { CliPool } from '../avatar/cliPool.js';
import type { PersonaConfig } from './types.js';

let root: string;
let mod: PersonaModule;
let receipt: ClaudeInputReceipt;
let fed = 0;
let persona: PersonaConfig;
let rows = 0;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-turn-duration-'));
  persona = defaultPersonaConfig('tovar', 'Tovar', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  persona.cli = { ...persona.cli, env: { CLAUDE_CONFIG_DIR: join(root, 'config') } };
  mod = new PersonaModule({ bus: new EventBus(), cwd: join(root, 'working'), sessionsDir: join(root, 'sessions'), persona });
  await mod.start();
  receipt = mod.observeInput().receipt as ClaudeInputReceipt;
  await mkdir(dirname(receipt.file), { recursive: true });
  fed = 0; rows = 0;
  pty.writes.length = 0;
});
afterEach(async () => {
  await mod.stopAndWait();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function feed(upTo: number) { pty.emit(live.buffer.slice(fed, upTo)); fed = upTo; }
const replyEnd = (turn: Turn) => live.buffer.indexOf('End', live.buffer.indexOf('🎤 Reply:', turn.replyPaintAt)) + 3;

/** One record row, linked to the row before it as the live record links them. */
const session = () => receipt.file.match(/([\da-f-]{36})\.jsonl$/)![1];
const row = (r: object) => JSON.stringify({ sessionId: session(), cwd: pty.cwd, isSidechain: false,
  uuid: `row-${++rows}`, parentUuid: rows > 1 ? `row-${rows - 1}` : null, ...r }) + '\n';
/** Beside each prompt a live record holds the tool list of its request (empty under the lock) and the request
 *  itself; a locked Claude terminal role's reply is released only on them. */
let requests = 0;
const plain = (r: object) => JSON.stringify({ sessionId: session(), ...r }) + '\n';
const vouched = () => plain({ type: 'api-request-shape', shapeHash: 'h1', shape: { system: [], tools: [] } }) + plain({ type: 'api-request', id: `q${++requests}`, shapeHash: 'h1', params: {} });
const prompt = (text: string) => row({ type: 'user', message: { role: 'user', content: text } }) + vouched();
/** The live shape: the thinking block's row already says end_turn. */
const thinking = (message: string) => row({ type: 'assistant', requestRef: `q${requests}`, message: { id: message, role: 'assistant', stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: 'made-up reasoning', signature: 'made-up' }] } });
const text = (message: string, reply: string) => row({ type: 'assistant', requestRef: `q${requests}`, message: { id: message, role: 'assistant', stop_reason: 'end_turn',
  content: [{ type: 'text', text: reply }] } });
const attachment = () => row({ type: 'attachment', attachment: { type: 'made-up' } });
const turnDuration = () => row({ type: 'system', subtype: 'turn_duration', durationMs: 4379, isMeta: false });
async function recorded(...lines: string[]) { await appendFile(receipt.file, lines.join('')); await receipt.refresh(); }

function send(line: string) {
  mod.markChatInput(); mod.write(bracketedPaste(line));
  mod.markChatInput(); mod.write('\r');
}

/** The live paint of turn 2's submit: the echo of the line, the box and the running footer. */
const submitPaint = live.buffer.slice(live.chunkEnds[live.chunkEnds.indexOf(second.runningPaintEnd) - 1]!, second.runningPaintEnd);

const RUNNING = { state: 'starting', detail: CLI_RUNNING_DETAIL };

describe('a Claude turn that thinks before it answers', () => {
  beforeEach(async () => {
    // Turn 1, whole and ended, so the record has a completed turn behind it.
    send('Is water wet?');
    feed(first.runningPaintEnd);
    await recorded(prompt('Is water wet?'));
    feed(first.turnEnd);
    mod.markChatInput(replyEnd(first));
    await recorded(text('msg_1', '🎤 Reply: Depends on definition 🎤 End'), attachment(), turnDuration());
    expect(mod.readiness).toEqual({ state: 'ready' });
    expect(mod.chatInputPending).toBe(false);
    // Turn 2 goes in and is taken: its running footer is on screen and its prompt is on the record.
    send('Is 391 prime?');
    pty.emit(submitPaint);
    await recorded(prompt('Is 391 prime?'));
    expect(mod.readiness).toMatchObject(RUNNING);
    expect(mod.chatInputPending).toBe(true);
  });

  it('RED: the thinking block\'s end_turn does not end the turn: both gates stay shut', async () => {
    await recorded(thinking('msg_2'));
    expect(receipt.turn).toEqual({ prompts: 2, ended: false });
    expect(mod.readiness).toMatchObject(RUNNING);
    expect(mod.chatInputPending).toBe(true);
  });

  it('RED: the next line is not written into the thinking CLI, and is released only by turn_duration', async () => {
    const pool = new CliPool({ bus: new EventBus(), sessionsDir: join(root, 'sessions'), personasDir: root,
      activePersona: () => ({ ...persona, avatar: { ...persona.avatar, enabled: true } }), createModule: () => mod });
    pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 300 });
    const refused = async () => {
      pty.writes.length = 0;
      const next = await pool.submit('conversation', 'What is two plus two?');
      expect(next.ok).toBe(false);
      expect(next.error).toMatch(/not ready/);
      expect(pty.writes).toEqual([]); // nothing was typed into the running turn
    };
    try {
      await recorded(thinking('msg_2')); // thinking is over; the answer is still to come
      await refused();
      await recorded(text('msg_2', '🎤 Reply: No, 17 times 23 🎤 End')); // the answer's own end_turn is not the end either
      expect(receipt.turn).toEqual({ prompts: 2, ended: false });
      await refused();
      await recorded(attachment());
      await refused();

      await recorded(turnDuration()); // the CLI's word that the whole turn is over
      expect(receipt.turn).toEqual({ prompts: 2, ended: true });
      expect(mod.readiness).toEqual({ state: 'ready' });
      expect(mod.chatInputPending).toBe(false);
      pty.writes.length = 0;
      void pool.submit('conversation', 'What is two plus two?').catch(() => undefined);
      await vi.waitFor(() => expect(pty.writes.join('')).toContain('What is two plus two?'), { timeout: 3_000, interval: 20 });
    } finally { pool.stopAll(); }
  });

  it('a turn_duration row of another session, or a meta one, does not end it', async () => {
    await recorded(thinking('msg_2'),
      row({ type: 'system', subtype: 'turn_duration', sessionId: '99999999-2222-4333-8444-555555555555' }),
      row({ type: 'system', subtype: 'turn_duration', isMeta: true }),
      row({ type: 'system', subtype: 'turn_duration', isSidechain: true }));
    expect(receipt.turn).toEqual({ prompts: 2, ended: false });
    expect(mod.chatInputPending).toBe(true);
  });
});
