/**
 * A Claude terminal role (chat, data, analyst) is held to its own record, not to a launch flag: a block read off
 * its screen is released only after the record was read, whole and trusted, and judged with the check the
 * conversation session uses (`cli/providers/claude/toolSurface.ts`). It fails closed: no record, a record that
 * went away or cannot be read, a declared tool, a call, or no answered request of the block's own kind closes the
 * CLI, and the block goes to nobody.
 *
 * The module is the real one and so is the record reader; the terminal's process is a double, and the record is a
 * real file under the config folder the persona's own environment names. The rows carry what a live Claude Code
 * 2.1.322 record has: the 23-tool list is the one the chat role declared before the fix.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import { SAFETY_STOPPED_TURN } from '../cli/providers/conversation/refusal.js';
import { logger } from '../core/logger.js';
import { ToolGuardLedger } from '../diagnostics/toolGuard.js';
import { defaultPersonaConfig } from './defaults.js';

const term = vi.hoisted(() => ({ paint: (_chunk: string) => {}, kills: 0 }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => {
  const events = new EventEmitter();
  return { pid: 4242, pty: { cols: 120 }, resize() {}, write() {},
    kill: () => { term.kills++; events.emit('exit', { exitCode: 1 }); },
    onData: (listener: (chunk: string) => void) => { term.paint = listener; return () => {}; },
    onExit: (listener: (...args: unknown[]) => void) => { events.on('exit', listener); return () => events.off('exit', listener); } };
} }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
import { PersonaModule } from './module.js';

const BROWSER = Array.from({ length: 20 }, (_, i) => ({ name: `mcp__claude-in-chrome__tool${i}` }));
const TODAY = [{ name: 'EndConversation' }, ...BROWSER, { name: 'DeferredToolPlaceholder' }, { name: 'advisor' }];
const shape = (tools: unknown = [], hash = 'h1') => ({ type: 'api-request-shape', shapeHash: hash, shape: { system: [], tools } });
const request = (id: string, hash = 'h1') => ({ type: 'api-request', id, shapeHash: hash, params: {} });
/** The answer row the CLI writes for a request: a reply in the persona's markers, or a skip. */
const replied = (id: string, text = 'made up') => ({ type: 'assistant', uuid: `a-${id}`, requestRef: id, message: { content: [{ type: 'text', text: `🎤 Reply:\n${text}\n🎤 End` }] } });
const skipped = (id: string) => ({ type: 'assistant', uuid: `a-${id}`, requestRef: id, message: { content: [{ type: 'text', text: '🎤 Skip\n🎤 End' }] } });

let root: string;
let mod: PersonaModule;
let blocks: string[];
/** Where this module's guard counts go beside its own: what the diagnostics route and file serve. */
let ledger: ToolGuardLedger;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nakama-claude-tool-guard-')); term.kills = 0; blocks = []; ledger = new ToolGuardLedger(); });
afterEach(async () => { vi.restoreAllMocks(); await mod?.stopAndWait().catch(() => undefined); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 }); });

async function started(over: { safeMode?: boolean; role?: string; recordWaitMs?: number } = {}): Promise<{ record: (...rows: object[]) => Promise<void>; raw: (text: string) => Promise<void>; file: string }> {
  const persona = defaultPersonaConfig('host', 'Host', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  persona.cli = { ...persona.cli, command: 'claude', args: ['--model', 'sonnet'], env: { CLAUDE_CONFIG_DIR: join(root, 'config') } };
  mod = new PersonaModule({ persona, bus: new EventBus(), cwd: join(root, 'working'), sessionsDir: join(root, 'logs'), recordWaitMs: over.recordWaitMs ?? 250, toolGuardLedger: ledger,
    ...(over.role ? { role: over.role } : {}), ...(over.safeMode === undefined ? {} : { safeMode: () => over.safeMode! }) });
  mod.onDecoderBlock((block) => blocks.push(block.kind === 'reply' ? block.text.trim() : `<skip>`));
  await mod.start();
  expect(mod.state).toBe('running');
  const file = (mod.observeInput().receipt as unknown as { file: string }).file;
  await mkdir(dirname(file), { recursive: true });
  return { file, raw: (text) => appendFile(file, text), record: async (...rows) => { await appendFile(file, rows.map((row) => JSON.stringify(row) + '\n').join('')); } };
}
/** The CLI paints a finished reply block, or a skip block, on its screen. */
const answers = (text: string) => term.paint(`\n🎤 Reply:\n${text}\n🎤 End\n`);
const skips = () => term.paint('\n🎤 Skip\n🎤 End\n');
const refused = () => vi.waitFor(() => expect(mod.state).toBe('error'), { timeout: 3000 });
const quiet = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a reply is released only on what the record says', () => {
  it('a record with an empty tool list, a request and its answer: the reply is released', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), replied('q1'));
    answers('hello chat');
    await vi.waitFor(() => expect(blocks).toEqual(['hello chat']));
    expect(mod.state).toBe('running');
    expect(term.kills).toBe(0);
  });

  it('the list the chat role declared before the fix (23 tools, 20 of a browser) closes the CLI, and the reply goes to nobody', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await started();
    await f.record(shape(TODAY), request('q1'), replied('q1'));
    answers('this must never reach chat');
    await refused();
    await quiet(120);
    expect(blocks).toEqual([]);
    expect(term.kills).toBe(1);
    expect(mod.detail!.startsWith(SAFETY_STOPPED_TURN)).toBe(true);
    expect(mod.detail).toContain('its tool list holds tools Nakama does not know');
    expect(mod.detail).toContain('EndConversation');
    expect(mod.detail).toContain('and 19 more');
    expect(JSON.stringify(warn.mock.calls)).toContain('a declared tool');
    expect(JSON.stringify(warn.mock.calls) + mod.detail).not.toContain('this must never reach chat');
  });

  it.each([['data'], ['analyst']])('the %s role is held to it too', async (role) => {
    const f = await started({ role });
    await f.record(shape(TODAY), request('q1'), replied('q1'));
    answers('nobody hears this');
    await refused();
    expect(blocks).toEqual([]);
  });

  it('a tool call in the record closes the CLI before the reply that follows it', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), { type: 'assistant', uuid: 'a1', requestRef: 'q1', message: { content: [{ type: 'tool_use', name: 'mcp__claude-in-chrome__navigate', input: { url: 'SECRET FROM CHAT' } }] } });
    answers('done');
    await refused();
    expect(blocks).toEqual([]);
    expect(mod.detail).toContain('Claude called a tool (mcp__claude-in-chrome__navigate)');
    expect(mod.detail).not.toContain('SECRET');
  });

  it('a file attachment row in the record closes the CLI before the reply that follows it', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), { type: 'attachment', attachment: { type: 'file', filename: 'C:\\SECRET-NAME.txt', displayPath: 'SECRET-NAME.txt', content: { type: 'text', file: { content: 'CANARY' } } } }, replied('q1'));
    answers('done');
    await refused();
    expect(blocks).toEqual([]);
    expect(mod.detail).toContain('Claude attached a file to a turn');
    expect(mod.detail).not.toMatch(/SECRET|CANARY/);
  });

  it('a reply with no answered request behind it is refused: an earlier turn\'s request does not vouch for it', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), replied('q1'));
    answers('first');
    await vi.waitFor(() => expect(blocks).toEqual(['first']));
    answers('second, with no request of its own');
    await refused();
    expect(blocks).toEqual(['first']);
    expect(mod.detail).toContain('an answer whose request is not in its record');
  });

  it('a record with turns in it but no tool list at all is refused (a hidden list is not an empty one)', async () => {
    const f = await started();
    await f.record({ type: 'user', uuid: 'u1', message: { content: 'hi' } });
    answers('hello');
    await refused();
    expect(blocks).toEqual([]);
    expect(mod.detail).toContain('did not declare its tools in its record');
  });

  it('each turn\'s own request releases its reply; a request whose answer is still on its way is waited for, not refused', async () => {
    const f = await started({ recordWaitMs: 1500 });
    await f.record(shape(), request('q1'), replied('q1'));
    answers('one');
    await vi.waitFor(() => expect(blocks).toEqual(['one']));
    await f.record(request('q2'));
    answers('two');
    await quiet(250);
    expect(blocks).toEqual(['one']); // the request is there, its answer row is not yet
    await f.record(replied('q2'));
    await vi.waitFor(() => expect(blocks).toEqual(['one', 'two']));
    expect(mod.state).toBe('running');
  });
});

describe('finding 1: a missing record is not a way round the check', () => {
  it('RED: a CLI that answers but never writes a record is refused after the bounded wait, logged with no reply text', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await started();
    answers('a reply with no record behind it');
    await refused();
    expect(blocks).toEqual([]);
    expect(term.kills).toBe(1);
    expect(mod.detail!.startsWith(SAFETY_STOPPED_TURN)).toBe(true);
    expect(mod.detail).toContain('wrote no record of this session');
    expect(JSON.stringify(warn.mock.calls)).toContain('no record');
    expect(JSON.stringify(warn.mock.calls) + mod.detail).not.toContain('a reply with no record behind it');
    expect(mod.toolGuard).toMatchObject({ refused: 1 });
    // The same count is in the diagnostics ledger, with the role and the reason's short form.
    expect(ledger.snapshot().run.counts).toEqual({ claude: { refused: 1, repaintsDropped: 0, recordsLeft: 0 } });
    expect(ledger.snapshot().last).toMatchObject([{ cli: 'claude', role: 'chat', personaId: 'host', kind: 'refused', what: 'no record of the session' }]);
    expect(JSON.stringify(ledger.snapshot())).not.toContain('a reply with no record behind it');
  });

  it('RED: every later block of that start is dropped too: nothing is released after a refusal', async () => {
    await started();
    answers('one');
    await refused();
    answers('two');
    await quiet(200);
    expect(blocks).toEqual([]);
  });

  it('a record that appears inside the wait is read and the reply is released', async () => {
    const f = await started({ recordWaitMs: 1500 });
    answers('the record is a moment behind');
    await quiet(200);
    expect(blocks).toEqual([]);
    await f.record(shape(), request('q1'), replied('q1'));
    await vi.waitFor(() => expect(blocks).toEqual(['the record is a moment behind']));
    expect(mod.state).toBe('running');
  });

  it('RED: a record read once (by the receipt check, not by a release) and gone before the first block is a refusal, at once', async () => {
    const f = await started({ recordWaitMs: 5000 });
    await f.record(shape(), request('q1'), replied('q1'));
    await mod.observeInput().receipt!.checkpoint(); // the injector's own read
    await rm(f.file);
    answers('first');
    await refused();
    expect(blocks).toEqual([]);
    expect(mod.detail).toContain('can no longer be read');
  });

  it('a record that was released on and then went away is refused', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), replied('q1'));
    answers('first');
    await vi.waitFor(() => expect(blocks).toEqual(['first']));
    await rm(f.file);
    answers('second');
    await refused();
    expect(blocks).toEqual(['first']);
    expect(mod.detail).toContain('can no longer be read');
  });
});

describe('finding 2: every release needs a trusted, completed read', () => {
  it('RED: an empty list with no request, then a valid request and its answer followed by a row that cannot be parsed: no delivery', async () => {
    const f = await started({ recordWaitMs: 2000 });
    await f.record(shape());
    answers('must not be released on a record that broke');
    await quiet(250); // inside the wait: a list, no request yet
    await f.raw(JSON.stringify(request('q1')) + '\n' + JSON.stringify(replied('q1')) + '\n' + '{"type":"assistant","broken\n');
    await refused();
    expect(blocks).toEqual([]);
    expect(mod.detail).toContain('can no longer be read');
  });

  it('RED: a record that cannot be parsed from its first read is refused, never released', async () => {
    const f = await started();
    await f.raw('not json at all\n');
    answers('x');
    await refused();
    expect(blocks).toEqual([]);
  });
});

describe('finding 3: a block spends only a request whose own answer is of its kind', () => {
  it('a skip is released on a request the record answered with a skip', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), skipped('q1'));
    skips();
    await vi.waitFor(() => expect(blocks).toEqual(['<skip>']));
  });

  it('RED: the same skip painted again spends nothing and does not close a healthy CLI', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), skipped('q1'));
    skips();
    await vi.waitFor(() => expect(blocks).toEqual(['<skip>']));
    skips(); skips();
    await quiet(900); // each repaint waits its own short time, one after the other
    expect(mod.state).toBe('running');
    expect(term.kills).toBe(0);
    expect(blocks).toEqual(['<skip>']); // a repaint is not a second skip
    expect(mod.toolGuard).toMatchObject({ refused: 0, repaintsDropped: 2 });
    expect(ledger.snapshot().run.counts).toEqual({ claude: { refused: 0, repaintsDropped: 2, recordsLeft: 0 } });
    expect(ledger.snapshot().last).toEqual([]);
  });

  it('RED: an old skip painted again does not take the next turn\'s request: the next turn\'s reply is still released', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), skipped('q1'));
    skips();
    await vi.waitFor(() => expect(blocks).toEqual(['<skip>']));
    // The next turn: its request and its answer (a reply) are in the record, and the screen repaints the old skip first.
    await f.record(request('q2'), replied('q2'));
    skips();
    answers('the real answer to the next turn');
    await vi.waitFor(() => expect(blocks).toEqual(['<skip>', 'the real answer to the next turn']));
    await quiet();
    expect(mod.state).toBe('running');
  });

  it('two skips on two turns are two skips', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), skipped('q1'));
    skips();
    await vi.waitFor(() => expect(blocks).toEqual(['<skip>']));
    await f.record(request('q2'), skipped('q2'));
    skips();
    await vi.waitFor(() => expect(blocks).toEqual(['<skip>', '<skip>']));
    expect(mod.state).toBe('running');
  });

  it('RED: a reply block cannot be released on a request the record answered with a skip', async () => {
    const f = await started();
    await f.record(shape(), request('q1'), skipped('q1'));
    answers('the record says this turn was skipped');
    await refused();
    expect(blocks).toEqual([]);
  });
});

describe('where there is no guard', () => {
  it('with the lock switched off in Settings there is no guard, as there is no lock', async () => {
    const f = await started({ safeMode: false });
    await f.record(shape(TODAY), request('q1'));
    answers('the user chose this');
    await vi.waitFor(() => expect(blocks).toEqual(['the user chose this']));
    expect(mod.state).toBe('running');
  });
});

describe('after a refusal', () => {
  it('the CLI stays refused when its process ends, and a restart is a new start with a new record', async () => {
    const f = await started();
    await f.record(shape(TODAY));
    answers('x');
    await refused();
    const detail = mod.detail;
    await quiet(120);
    expect([mod.state, mod.detail]).toEqual(['error', detail]);
    await mod.start();
    expect(mod.state).toBe('running');
    const next = (mod.observeInput().receipt as unknown as { file: string }).file;
    expect(next).not.toBe(f.file);
    await mkdir(dirname(next), { recursive: true });
    await appendFile(next, [shape(), request('q1'), replied('q1')].map((row) => JSON.stringify(row) + '\n').join(''));
    answers('a fresh start');
    await vi.waitFor(() => expect(blocks).toEqual(['a fresh start']));
  });
});
