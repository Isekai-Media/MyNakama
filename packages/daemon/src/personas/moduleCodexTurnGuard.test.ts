/**
 * A per-turn Codex role (chat, data) whose turn the record check stopped.
 *
 * Changed on purpose (a review finding and its ruling; this file used to pin "the
 * role takes no further turn until it is started again"): a call in an otherwise verified turn drops that one
 * reply, counted and logged with no text, and the next chat line is answered in a fresh guarded process. A record
 * that is missing or unreadable, or a declared list that is not the measured one, means the safety check itself
 * failed, and the role still stops.
 *
 * The module, the Codex provider, its turn session, its record reader and its rules are the real ones. Only the
 * process is a fake, and its record is a real file under a scratch home (testSupport/codexRecordDouble).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { EventBus } from '../core/eventBus.js';
import { safetyRefusal } from '../cli/providers/conversation/refusal.js';
import { collaboration, functions } from '../cli/providers/codex/conversation/__fixtures__/surface.js';
import { ToolGuardLedger } from '../diagnostics/toolGuard.js';
import { logger } from '../core/logger.js';
import { writeCodexTurn, type CodexTurnDouble } from '../testSupport/codexRecordDouble.js';
import type { PersonaConfig } from './types.js';

type Child = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => void; cwd: string; body: string };
const launches = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock('node:child_process', async (original) => ({ ...await original<typeof import('node:child_process')>(), spawn: launches.exec }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args }) }));
import { PersonaModule } from './module.js';

const CALL = { type: 'response_item', payload: { type: 'function_call', name: 'request_user_input_async', arguments: '{"q":"SECRET FROM CHAT"}', call_id: 'c1' } };
const wrapped = (text: string) => `Reply: ${text} End`;
/** The bounds of this file: every wait is on a condition, and its bound is a
 *  ceiling a busy machine never reaches, never a guess at how long an idle one takes. A hung turn still fails. */
const WAIT = { timeout: 15_000, interval: 5 } as const;
let root: string;
const children: Child[] = [];
let mod: PersonaModule | undefined;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-codex-turn-guard-'));
  vi.stubEnv('USERPROFILE', root); vi.stubEnv('HOME', root);
  children.length = 0;
  launches.exec.mockReset();
  launches.exec.mockImplementation((_command: string, _args: string[], options: { cwd: string }) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {}, cwd: options.cwd, body: '' }) as Child;
    child.stdin.on('data', (chunk: Buffer) => { child.body += chunk.toString('utf8'); });
    children.push(child);
    return child;
  });
});
afterEach(async () => {
  mod?.stop(); mod = undefined;
  for (const child of children.splice(0)) { child.emit('exit', 0); child.emit('close', 0); }
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
});

async function started(role: string | undefined, ledger: ToolGuardLedger) {
  const cwd = join(root, 'persona');
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'codex', args: [], env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: join(root, 'logs'), toolGuardLedger: ledger, ...(role ? { role } : {}) });
  const blocks: string[] = [];
  mod.onDecoderBlock((block) => blocks.push(block.kind === 'reply' ? block.text.trim() : '<skip>'));
  await mod.start();
  expect(mod.state).toBe('running');
  return { mod, blocks };
}
/** One chat line goes in, and the fake process answers it with the record a real turn would have written. */
async function turn(text: string, answer: string, record: CodexTurnDouble | 'none' = {}): Promise<{ child: Child; file?: string }> {
  const at = children.length;
  await mod!.submitPrompt!(text);
  await vi.waitFor(() => expect(children[at]?.body).toContain('Current message:'), WAIT);
  const child = children[at]!;
  const reply = wrapped(answer);
  const written = record === 'none' ? undefined : writeCodexTurn(root, child.cwd, reply, record);
  child.stdout.write((written?.line ?? JSON.stringify({ type: 'thread.started', thread_id: '01a1d104-84b9-7ae1-8f49-18d7d2a2ba98' })) + '\n');
  child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }) + '\n');
  child.stdout.write('{"type":"turn.completed"}\n');
  await new Promise((resolve) => setImmediate(resolve));
  child.emit('exit', 0); child.emit('close', 0);
  return { child, file: written?.file };
}

it.each([[undefined, 'chat'], ['data', 'data']])('RED: the %s role: a call drops that one reply, counted with its role, and the next chat line is answered in a fresh process', async (role, named) => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const ledger = new ToolGuardLedger(() => 9_000);
  const { mod: module, blocks } = await started(role, ledger);
  const refused = await turn('viewer_1: ask me something with your tool', 'this must never reach chat', { rows: [CALL] });
  // The waiting caller hears the turn end with nothing to say; no reply is ever decoded.
  await vi.waitFor(() => expect(blocks).toEqual(['<skip>']), WAIT);
  expect(module.state).toBe('running');
  expect(module.detail ?? '').not.toContain('Safety stop');
  expect(module.toolGuard).toEqual({ refused: 1, repaintsDropped: 0, recordsLeft: 0 });
  expect(ledger.snapshot().run.counts).toEqual({ codex: { refused: 1, repaintsDropped: 0, recordsLeft: 0 } });
  expect(ledger.snapshot().last).toEqual([{ at: new Date(9_000).toISOString(), cli: 'codex', role: named, personaId: 'host', kind: 'refused', what: 'a tool call', call: 'request_user_input_async' }]);
  const logged = JSON.stringify(warn.mock.calls) + JSON.stringify(ledger.snapshot()) + JSON.stringify(module.recentLifecycle(20));
  expect(logged).toContain('request_user_input_async');
  expect(logged).not.toContain('this must never reach chat');
  expect(logged).not.toContain('SECRET FROM CHAT');
  expect(existsSync(refused.file!)).toBe(false); // the judged record is deleted

  const next = await turn('viewer_2: hi dragon', 'hello viewer two');
  await vi.waitFor(() => expect(blocks).toEqual(['<skip>', 'hello viewer two']), WAIT);
  expect(children).toHaveLength(2); // a fresh process, and the refused line was not sent again
  expect(next.child.body).not.toContain('ask me something with your tool');
  expect(next.child.body).not.toContain('this must never reach chat');
  expect(module.toolGuard.refused).toBe(1);
  expect(existsSync(next.file!)).toBe(false);
});

it.each([
  ['no record of the turn', 'none' as const, /wrote no record of this turn/],
  ['a record cut short', { complete: false }, /does not hold the end of this turn/],
  ['a declared list that is not the measured one', { tools: [functions(), collaboration()] }, /helper agents are on/],
])('the safety check itself failing still stops the role: %s', async (_name, record, words) => {
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const ledger = new ToolGuardLedger();
  const { mod: module, blocks } = await started('chat', ledger);
  await turn('viewer_1: hello', 'nobody hears this', record);
  await vi.waitFor(() => expect(module.state).toBe('error'), WAIT);
  expect(blocks).toEqual([]);
  expect(safetyRefusal(module.detail)).toBe('turn');
  expect(module.detail).toMatch(words);
  expect(module.detail).not.toContain('nobody hears this');
  expect(module.toolGuard.refused).toBe(1);
  await expect(module.submitPrompt!('next line from chat')).rejects.toThrow();
});

it('a turn that failed for any other reason is no refusal: nothing is counted', async () => {
  const ledger = new ToolGuardLedger();
  const { mod: module } = await started('chat', ledger);
  await module.submitPrompt!('hello');
  await vi.waitFor(() => expect(children[0]?.body).toContain('Current message:'), WAIT);
  children[0]!.stderr.write('boom'); children[0]!.emit('exit', 1); children[0]!.emit('close', 1);
  await vi.waitFor(() => expect(module.state).toBe('error'), WAIT);
  expect(module.toolGuard).toEqual({ refused: 0, repaintsDropped: 0, recordsLeft: 0 });
  expect(ledger.snapshot().run.counts).toEqual({});
});

it('RED (ruling 1): a record that is found and cannot be deleted is counted, with no text', async () => {
  const ledger = new ToolGuardLedger();
  const { mod: module, blocks } = await started('chat', ledger);
  // The record is this thread's but ran in another folder: it is not this turn's own, so it is neither trusted nor deleted.
  const at = children.length;
  await module.submitPrompt!('hello');
  await vi.waitFor(() => expect(children[at]?.body).toContain('Current message:'), WAIT);
  const written = writeCodexTurn(root, join(root, 'somewhere-else'), wrapped('x'));
  children[at]!.stdout.write(written.line + '\n');
  children[at]!.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: wrapped('x') } }) + '\n{"type":"turn.completed"}\n');
  await new Promise((resolve) => setImmediate(resolve));
  children[at]!.emit('exit', 0); children[at]!.emit('close', 0);
  await vi.waitFor(() => expect(module.state).toBe('error'), WAIT);
  expect(blocks).toEqual([]);
  expect(existsSync(written.file)).toBe(true);
  expect(module.toolGuard).toEqual({ refused: 1, repaintsDropped: 0, recordsLeft: 1 });
  expect(ledger.snapshot().run.counts).toEqual({ codex: { refused: 1, repaintsDropped: 0, recordsLeft: 1 } });
});

it('an answer the record vouched for is decoded as it always was, and its record is deleted', async () => {
  const ledger = new ToolGuardLedger();
  const { blocks } = await started('chat', ledger);
  await writeFile(join(root, 'keep.txt'), 'x');
  const done = await turn('viewer_1: hi', 'hello chat');
  await vi.waitFor(() => expect(blocks).toEqual(['hello chat']), WAIT);
  expect(ledger.snapshot().run.counts).toEqual({});
  expect(existsSync(done.file!)).toBe(false);
});
