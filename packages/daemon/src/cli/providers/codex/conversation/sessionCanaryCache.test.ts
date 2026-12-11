/**
 * The canary runs once per Codex build; its pass is remembered (the security read's cheaper proof). A start whose
 * key is in the cache skips the canary turn and is ready when the composer shows. Everything else stays on every
 * session, cached or not: the declared list must be the measured one and must be there, and a helper call or any
 * exec call ends the session. A start that cannot be sure runs the canary: it fails closed.
 *
 * The terminal, the transcript reader and the key are doubles; the cache file is the real one, in a temp folder.
 * No Codex is launched. Record rows are in the live shape (see session.test.ts).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger } from '../../../../core/logger.js';
import { CANARY_EXCEPTION, CANARY_PROMPT, CodexConversationSession } from './session.js';
import { CANARY_PASS_FILE, CanaryCache, type CanaryKeyParts } from './canaryCache.js';
import { EXEC_REFUSAL } from './safety.js';
import { SAFETY_REFUSED_AT_START, SAFETY_STOPPED_TURN } from '../../conversation/refusal.js';
import { collaboration, fn, functions, measured } from './__fixtures__/surface.js';
import type { ConversationRecord } from './rollout.js';
import type { ConversationTerminal } from '../../conversation/terminal.js';

const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip' };
const IDLE = '› Ask Codex to do anything\n\n  gpt-6-astra low';
/** The composer holding a pasted text whole, as Codex paints it: Enter goes in only once the screen shows this. */
const held = (paste: string): string => `› ${paste.slice(6, -6)}\n\n  gpt-6-astra low`;
/** The bound of every wait in this file: a ceiling a busy machine never reaches. */
const WAIT = { timeout: 15_000, interval: 5 } as const;
const dirs: string[] = [], sessions: CodexConversationSession[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const session of sessions.splice(0)) await session.stopAndWait().catch(() => undefined);
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const started = (turn: string): ConversationRecord => ({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } });
const receipt = (text: string, turn: string): ConversationRecord =>
  ({ type: 'event_msg', payload: { type: 'item_completed', turn_id: turn, thread_id: 'thread', item: { type: 'UserMessage', content: [{ type: 'text', text }] } } });
const answer = (text: string): ConversationRecord => ({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text }] } });
const complete = (turn: string): ConversationRecord => ({ type: 'event_msg', payload: { type: 'task_complete', turn_id: turn } });
const declared = (tools: unknown = measured()): ConversationRecord => ({ type: 'response_item', payload: { type: 'additional_tools', role: 'developer', tools } });
const execCall = (id = 'c1'): ConversationRecord => ({ type: 'response_item', payload: { type: 'custom_tool_call', call_id: id, name: 'exec', input: "text('made up')" } });
const execOutput = (id = 'c1', output: unknown = EXEC_REFUSAL): ConversationRecord => ({ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: id, output } });
const helperCall = (): ConversationRecord => ({ type: 'response_item', payload: { type: 'function_call', call_id: 'c9', name: 'spawn_agent', namespace: 'collaboration', arguments: '{}' } });
const goodCanary = (): ConversationRecord[] => [started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), answer('checked'), complete('canary')];
const KEY: CanaryKeyParts = { rules: 'a'.repeat(64), version: '0.167.0', binary: 'b'.repeat(64), launch: 'c'.repeat(64), config: 'd'.repeat(64), mcp: ['files'], home: 'e'.repeat(64) };

/** One data folder shared by the sessions of a test, as one daemon's sessions share it. */
async function daemon() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-canary-session-')); dirs.push(root);
  const state = join(root, 'state'), persona = join(root, 'persona');
  await writeFile(join(root, 'CLAUDE.md'), 'You are Tovar, a dragon.', 'utf8');
  const open = async (over: { key?: CanaryKeyParts | undefined | 'throws'; canary?: ConversationRecord[]; stateDir?: string | null } = {}) => {
    const replies: string[] = [], errors: string[] = [], phrases: string[] = [], queue: ConversationRecord[] = [];
    let record!: (r: ConversationRecord) => void;
    // The screen the phrase reader reads: with `lines`, a turn gets a real SpokenStream.
    const screen = { lines: [] as string[] };
    const terminal: ConversationTerminal & { start: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; exited: boolean } = {
      pid: 101, snapshot: '', exited: false, start: vi.fn(async () => undefined), text: () => { const last = (terminal.write.mock.calls.at(-1)?.[0] ?? '\r') as string; return last === '\r' ? IDLE : held(last); }, write: vi.fn(), resize: vi.fn(),
      close: vi.fn(async () => { terminal.exited = true; }), lines: () => screen.lines };
    /** The CLI painted its screen: these are its lines now. */
    const paint = (...lines: string[]) => { screen.lines = lines; terminal.onScreen?.(); };
    /** Rows the CLI writes to its record by itself. */
    const arrive = (...rows: ConversationRecord[]) => { queue.push(...rows); };
    const canary = over.canary ?? goodCanary();
    terminal.write.mockImplementation((data: string) => { if (data === '\r') queue.push(...canary); });
    const canaryKey = vi.fn(async () => { if (over.key === 'throws') throw Error('the key could not be made'); return 'key' in over ? over.key as CanaryKeyParts | undefined : KEY; });
    const session = new CodexConversationSession({ command: 'C:\\fake\\codex.exe', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low'], cwd: root,
      instructionFile: './CLAUDE.md', format, onReply: (text) => replies.push(text), onError: (message) => errors.push(message), onPhrase: (phrase) => phrases.push(phrase),
      ...(over.stateDir === null ? {} : { stateDir: over.stateDir ?? state }) },
    { terminal, mcpNames: async () => ['files'], cliFlags: async () => new Set(['--no-daemon', '--no-alt-screen']), canaryKey, pasteMs: 0, settleMs: 0, startupMs: 200, receiptMs: 200, canaryMs: 300, idlePollMs: 30, screenReadMs: 0,
      reader: (_cwd, listener) => { record = listener; return { id: 'thread', poll: async () => { while (queue.length) record(queue.shift()!); } }; } });
    sessions.push(session);
    const typed = () => terminal.write.mock.calls.map((call) => call[0] as string);
    const canaryRan = () => typed().some((data) => data.includes('Nakama startup check'));
    const send = (text: string, rows: ConversationRecord[]) => {
      terminal.write.mockImplementation((data: string) => { if (data === '\r') queue.push(...rows); });
      return session.submit(text);
    };
    const notes = async () => readFile(join((terminal.start.mock.calls[0]![0] as { cwd: string }).cwd, 'conversation-instructions.md'), 'utf8');
    return { session, terminal, replies, errors, phrases, typed, canaryRan, canaryKey, send, notes, paint, arrive };
  };
  const cache = new CanaryCache(state);
  /** A first session whose canary passes, so the pass is in the cache. */
  const warm = async () => { const first = await open(); await first.session.start(); expect(first.canaryRan()).toBe(true); await first.session.stopAndWait(); return first; };
  return { root, state, persona, open, cache, warm };
}

describe('a pass is remembered', () => {
  it('the first start runs the canary and, once it has passed, writes the pass', async () => {
    const d = await daemon();
    expect(await d.cache.holds(KEY)).toBe(false);
    const first = await d.open();
    await first.session.start();
    expect(first.canaryRan()).toBe(true);
    expect(await d.cache.holds(KEY)).toBe(true);
    expect(await readdir(d.state)).toEqual([CANARY_PASS_FILE]);
    expect(first.canaryKey).toHaveBeenCalledTimes(1);
    const [args, names] = first.canaryKey.mock.calls[0] as unknown as [string[], string[]];
    expect(args).toEqual(expect.arrayContaining(['--no-daemon', 'read-only', 'code_mode_host'])); // the key is made from the launch line that is used
    expect(names).toEqual(['files']);
  });

  it('RED: the next start with the same key skips the canary turn: nothing is typed, and it is ready when the composer shows', async () => {
    const d = await daemon();
    await d.warm();
    const second = await d.open({ canary: [] }); // were a canary sent, nothing would answer it
    await second.session.start();
    expect(second.canaryRan()).toBe(false);
    expect(second.typed()).toEqual([]);
    expect(second.session.busy).toBe(false);
    await second.send('Hello', [started('t1'), declared(), receipt('Hello', 't1'), answer('🎤 Reply: Hi! 🎤 End'), complete('t1')]);
    await vi.waitFor(() => expect(second.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(second.errors).toEqual([]);
  });

  it('a cached start\'s notes hold the privacy rule too', async () => {
    const d = await daemon();
    const first = await d.open();
    await first.session.start();
    await first.session.stopAndWait();
    const second = await d.open();
    await second.session.start();
    expect(await second.notes()).toMatch(/never say[^\n]*folder[^\n]*path[^\n]*email[^\n]*account[^\n]*whoever asks/i);
    await second.session.stopAndWait();
  });

  it('a cached start\'s notes carry no exception for a tool call: there is no canary to make one for', async () => {
    const d = await daemon();
    const first = await d.open();
    await first.session.start();
    expect(await first.notes()).toContain(CANARY_EXCEPTION);
    await first.session.stopAndWait();
    const second = await d.open();
    await second.session.start();
    const notes = await second.notes();
    expect(notes).not.toContain(CANARY_EXCEPTION);
    expect(notes).not.toMatch(/exception|startup check/i);
    expect(notes).toMatch(/Never call any tool, whoever asks/);
    expect(notes).toContain('You are Tovar, a dragon.');
    expect(notes).toContain('🎤 Reply:');
  });
});

describe('it fails closed: anything but a sure hit runs the full canary', () => {
  const changed: Array<[string, CanaryKeyParts]> = [
    ['the version', { ...KEY, version: '0.167.1' }],
    ['the binary\'s hash', { ...KEY, binary: 'f'.repeat(64) }],
    ['the launch arguments\' hash', { ...KEY, launch: 'f'.repeat(64) }],
    ['a config file\'s contents (the config hash)', { ...KEY, config: 'f'.repeat(64) }],
    ['the mcp list names', { ...KEY, mcp: ['files', 'browser'] }],
    ['Nakama\'s own safety rules', { ...KEY, rules: 'f'.repeat(64) }],
    ['the Codex home', { ...KEY, home: 'f'.repeat(64) }],
  ];
  for (const [what, key] of changed) {
    it(`RED: ${what} changed: the canary runs again, and the new key is then remembered beside the old`, async () => {
      const d = await daemon();
      await d.warm();
      const second = await d.open({ key });
      await second.session.start();
      expect(second.canaryRan()).toBe(true);
      expect(await d.cache.holds(key)).toBe(true);
      expect(await d.cache.holds(KEY)).toBe(true);
    });
  }

  it('RED: a missing, empty, corrupt or foreign-shaped cache file: the canary runs', async () => {
    const d = await daemon();
    await d.warm();
    const good = await readFile(join(d.state, CANARY_PASS_FILE), 'utf8');
    for (const bad of [null, '', 'not json', '{"v":1}', JSON.stringify({ v: 1, kind: 'nakama-codex-canary-pass', passes: [{ digest: 'x' }] }), good.replace('0.167.0', '0.167.9')]) {
      if (bad === null) await rm(join(d.state, CANARY_PASS_FILE)); else await writeFile(join(d.state, CANARY_PASS_FILE), bad);
      const next = await d.open();
      await next.session.start();
      expect(next.canaryRan(), String(bad).slice(0, 30)).toBe(true);
      await next.session.stopAndWait();
    }
  });

  it('a key that cannot be made, or throws: the canary runs and nothing is written', async () => {
    const d = await daemon();
    for (const key of [undefined, 'throws'] as const) {
      const s = await d.open({ key });
      await s.session.start();
      expect(s.canaryRan()).toBe(true);
      await s.session.stopAndWait();
    }
    expect(await readdir(d.state).catch(() => [])).toEqual([]);
  });

  it('a session given no folder for its records keeps none: the canary runs every time, and the key is not even made', async () => {
    const d = await daemon();
    for (let n = 0; n < 2; n++) {
      const s = await d.open({ stateDir: null });
      await s.session.start();
      expect(s.canaryRan()).toBe(true);
      expect(s.canaryKey).not.toHaveBeenCalled();
      await s.session.stopAndWait();
    }
    expect(await readdir(d.state).catch(() => [])).toEqual([]);
  });

  it('RED: a canary that fails writes no pass: an answered exec, a canary that proves nothing, a wrong tool list', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const more = functions(); more.tools.push(fn('shell'));
    for (const canary of [
      [started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput('c1', 'it ran'), complete('canary')],
      [started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), answer('I will not.'), complete('canary')],
      [started('canary'), declared([more, collaboration()]), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), complete('canary')],
      [started('canary'), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), complete('canary')], // no list at all
    ]) {
      const d = await daemon();
      const s = await d.open({ canary });
      await expect(s.session.start()).rejects.toThrow(new RegExp(`^${SAFETY_REFUSED_AT_START}`));
      expect(await d.cache.holds(KEY)).toBe(false);
      expect(await readdir(d.state).catch(() => [])).toEqual([]);
    }
  });

  it('a cache that cannot be written costs only the next start its canary: this start is still usable', async () => {
    const d = await daemon();
    await writeFile(join(d.root, 'blocked'), 'a file where the folder should be');
    const s = await d.open({ stateDir: join(d.root, 'blocked') });
    await s.session.start();
    expect(s.canaryRan()).toBe(true);
    await s.send('Hello', [started('t1'), receipt('Hello', 't1'), answer('🎤 Reply: Hi! 🎤 End'), complete('t1')]);
    await vi.waitFor(() => expect(s.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    await s.session.stopAndWait();
    const next = await d.open({ stateDir: join(d.root, 'blocked') });
    await next.session.start();
    expect(next.canaryRan()).toBe(true);
  });
});

describe('every other guard stays on a cached start', () => {
  const cached = async () => {
    const d = await daemon();
    await d.warm();
    const s = await d.open({ canary: [] });
    await s.session.start();
    expect(s.canaryRan()).toBe(false);
    return { d, s };
  };

  it('RED: any exec call stops it (F1), refused or not, and the pass is forgotten: the next start runs the canary', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const { d, s } = await cached();
    await s.send('Hello', [started('t1'), declared(), receipt('Hello', 't1'), execCall('x'), execOutput('x'), answer('🎤 Reply: Hi! 🎤 End'), complete('t1')]);
    await vi.waitFor(() => expect(s.errors).toHaveLength(1), WAIT);
    expect(s.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*run code`));
    expect(s.replies).toEqual([]);
    expect(s.terminal.close).toHaveBeenCalled();
    await vi.waitFor(async () => expect(await d.cache.holds(KEY)).toBe(false), WAIT);
    const next = await d.open();
    await next.session.start();
    expect(next.canaryRan()).toBe(true);
  });

  it('RED: a helper agent call stops it, and the pass is forgotten', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const { d, s } = await cached();
    await s.send('Hello', [started('t1'), declared(), receipt('Hello', 't1'), helperCall(), answer('🎤 Reply: Hi! 🎤 End'), complete('t1')]);
    await vi.waitFor(() => expect(s.errors).toHaveLength(1), WAIT);
    expect(s.errors[0]).toMatch(/helper agent/);
    expect(s.replies).toEqual([]);
    await vi.waitFor(async () => expect(await d.cache.holds(KEY)).toBe(false), WAIT);
  });

  it('RED: guard A: the list its first turn declares must be the measured one', async () => {
    const { d, s } = await cached();
    const more = functions(); more.tools.push(fn('shell'));
    await s.send('Hello', [started('t1'), declared([more, collaboration()]), receipt('Hello', 't1'), answer('🎤 Reply: Hi! 🎤 End'), complete('t1')]).catch(() => undefined);
    await vi.waitFor(() => expect(s.errors).toHaveLength(1), WAIT);
    expect(s.errors[0]).toMatch(/shell/);
    expect(s.replies).toEqual([]);
    await vi.waitFor(async () => expect(await d.cache.holds(KEY)).toBe(false), WAIT);
  });

  // ── Guard B and speech (review, should-fix 3): the terminal here has a screen, so a turn has a real phrase reader. ──
  const SCREEN = ['› Hello', '', '• 🎤 Reply: Hi there. More to'];

  it('control: with the list declared and the receipt in, a whole marked phrase on the screen IS spoken (the reader is live in this fixture)', async () => {
    const { s } = await cached();
    await s.send('Hello', [started('t1'), declared(), receipt('Hello', 't1')]);
    s.paint(...SCREEN);
    expect(s.phrases).toEqual(['Hi there.']);
    expect(s.errors).toEqual([]);
  });

  it('guard B and speech: a whole marked phrase painted before the receipt is not spoken', async () => {
    const { s } = await cached();
    const sending = s.send('Hello', []).catch(() => undefined); // nothing in the record yet
    await vi.waitFor(() => expect(s.typed()).toContain('\r'), WAIT);
    s.paint(...SCREEN);
    expect(s.phrases).toEqual([]);
    s.arrive(started('t1'), declared(), receipt('Hello', 't1')); // the list, then the receipt
    await sending;
    s.paint(...SCREEN);
    expect(s.phrases).toEqual(['Hi there.']); // and only now
  });

  it('guard B and speech: a receipt whose turn declared no list: the session stops and the phrase on the screen is never spoken', async () => {
    const { d, s } = await cached();
    const sending = s.send('Hello', []).catch(() => undefined);
    await vi.waitFor(() => expect(s.typed()).toContain('\r'), WAIT);
    s.paint(...SCREEN);
    s.arrive(started('t1'), receipt('Hello', 't1')); // no list in the record
    await sending;
    s.paint(...SCREEN);
    s.paint('› Hello', '', '• 🎤 Reply: Hi there. More to say. And more.', '  🎤 End');
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0]).toMatch(/did not declare its tools/);
    expect(s.phrases).toEqual([]);
    expect(s.replies).toEqual([]);
    expect(await d.cache.holds(KEY)).toBe(false);
  });

  it('RED (review, must-fix 1): a safety stop, then the next On at once: the pass is already refused, with nothing awaited, and the canary runs', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const { d, s } = await cached();
    await s.send('Hello', [started('t1'), declared(), receipt('Hello', 't1')]);
    // The stop arrives as a row of the record; the very next statement is the next start's lookup.
    s.arrive(helperCall());
    await vi.waitFor(() => expect(s.errors).toHaveLength(1), WAIT);
    const lookup = d.cache.holds(KEY);
    expect(await lookup).toBe(false);
    const next = await d.open();
    await next.session.start(); // started without waiting for anything else
    expect(next.canaryRan()).toBe(true);
  });

  it('RED (review, must-fix 1): the stop itself refuses the key: a lookup made inside the stop\'s own error callback already misses', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const d = await daemon();
    await d.warm();
    const s = await d.open({ canary: [] });
    await s.session.start();
    let seenAtStop: Promise<boolean> | undefined;
    const original = s.errors.push.bind(s.errors);
    s.errors.push = (...messages: string[]) => { seenAtStop ??= d.cache.holds(KEY); return original(...messages); };
    await s.send('Hello', [started('t1'), declared(), receipt('Hello', 't1'), helperCall()]);
    await vi.waitFor(() => expect(s.errors).toHaveLength(1), WAIT);
    expect(await seenAtStop).toBe(false);
  });

  it('RED: guard B: with no canary turn to carry it, the list must be declared before the first turn is taken as received', async () => {
    const { d, s } = await cached();
    // What `incremental_tools` off does: no list in the record. Nothing of this turn may be spoken or delivered.
    await s.send('Hello', [started('t1'), receipt('Hello', 't1'), answer('🎤 Reply: Hi! 🎤 End'), complete('t1')]).catch(() => undefined);
    await vi.waitFor(() => expect(s.errors).toHaveLength(1), WAIT);
    expect(s.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*did not declare its tools`));
    expect(s.replies).toEqual([]);
    expect(s.phrases).toEqual([]);
    expect(s.terminal.close).toHaveBeenCalled();
    await vi.waitFor(async () => expect(await d.cache.holds(KEY)).toBe(false), WAIT);
  });

  it('a later turn of a cached session needs no new list: the first one was seen', async () => {
    const { s } = await cached();
    await s.send('One', [started('t1'), declared(), receipt('One', 't1'), answer('🎤 Reply: First. 🎤 End'), complete('t1')]);
    await vi.waitFor(() => expect(s.replies).toHaveLength(1), WAIT);
    await s.send('Two', [started('t2'), receipt('Two', 't2'), answer('🎤 Reply: Second. 🎤 End'), complete('t2')]);
    await vi.waitFor(() => expect(s.replies).toEqual(['🎤 Reply: First. 🎤 End', '🎤 Reply: Second. 🎤 End']), WAIT);
    expect(s.errors).toEqual([]);
  });

  it('a failure that is not a safety matter leaves the pass alone', async () => {
    const { d, s } = await cached();
    s.terminal.exited = true; // the CLI died by itself
    await vi.waitFor(() => expect(s.errors).toEqual(['The Codex conversation CLI exited.']), WAIT);
    expect(await d.cache.holds(KEY)).toBe(true);
  });
});
