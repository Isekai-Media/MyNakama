/**
 * One running Codex CLI for the conversation role, owned the conversation prototype's way (`lib/codex-native.mjs`):
 * the record owns the turn. The exact receipt of the prompt opens it, the final message is the answer, and
 * `task_complete` / `turn_aborted` carrying the turn's own `turn_id` ends it. The screen decides nothing here but
 * "is the composer empty" before a line goes in.
 *
 * The safety conditions are all read from the same record: a canary turn at every start proves the code
 * runner refuses; the declared tool list must be the measured one and must be there at all; a helper agent call,
 * a call to anything unmeasured, or a code runner that answers ends the session. The catalog side-message tool
 * may be declared: the screen is not spoken while it is, and a call to it still ends the session.
 *
 * The terminal and the transcript reader are doubles. The record rows carry the fields a live Codex 0.167.0
 * conversation wrote (scratch probes, 2026-11-11), with made-up text. Per turn:
 * `event_msg` / `task_started` (turn_id); a `response_item` user message; `event_msg` / `item_completed` with a
 * `UserMessage` item (turn_id, thread_id, content parts of type `text`); an `AgentMessage` item; a `response_item`
 * assistant message with `phase: final_answer`; then `event_msg` / `task_complete` (turn_id, last_agent_message).
 * A session's first turn also writes developer messages, startup context and one `additional_tools` row between
 * `task_started` and the receipt. A tool call is a `response_item` (`custom_tool_call` for `exec`, `function_call`
 * with a `namespace` for the rest) and its result a `…_output` row with the same `call_id`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from '../../../../core/logger.js';
import { SCREEN_POLL_MS, pasteLandBudgetMs } from '../../conversation/session.js';
import { CANARY_EXCEPTION, CANARY_PROMPT, CodexConversationSession } from './session.js';
import { EXEC_REFUSAL } from './safety.js';
import { SAFETY_REFUSED_AT_START, SAFETY_STOPPED_TURN } from '../../conversation/refusal.js';
import { NESTED, collaboration, exec, fn, functions, measured } from './__fixtures__/surface.js';
import type { ConversationRecord } from './rollout.js';
import type { ConversationTerminal } from '../../conversation/terminal.js';

/** The session's polls wait on `node:timers/promises`, which fake timers do not reach. Routed through the global
 *  `setTimeout`, looked up at each call, they wait on the fake clock while a test has one installed and on the real
 *  clock everywhere else. */
vi.mock('node:timers/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:timers/promises')>()),
  setTimeout: <T>(ms?: number, value?: T): Promise<T> => new Promise((resolve) => { globalThis.setTimeout(() => resolve(value as T), ms); }),
}));

const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip' };
const IDLE = '› Ask Codex to do anything\n\n  gpt-6-astra low';
/** What a bracketed paste holds, as text (a non-ASCII character goes in as Win32 key events on Windows). */
const pastedText = (data: string): string => data.slice(6, -6)
  .replace(/\x1b\[0;0;0;0;0;1_/g, '').replace(/\x1b\[0;0;(\d+);1;0;1_/g, (_m, unit: string) => String.fromCharCode(Number(unit)));
/** The composer holding a pasted text whole, as Codex 0.167.0 paints it (seen live, 2026-11-11): over 1,000
 *  characters a placeholder that counts the text's characters (code points); otherwise the text itself, wrapped,
 *  its further rows indented. */
const held = (text: string): string => (text.length > 1000 ? `› [Pasted Content ${[...text].length} chars]`
  : '› ' + text.split('\n').flatMap((line) => line.match(/.{1,116}/g) ?? ['']).join('\n  ')) + '\n\n  gpt-6-astra low';
/** Codex 0.172.0's split (measured live, 2026-12-02): a long paste that begins with "[" has the "[" taken as typed
 *  and the rest collapsed, "[[Pasted Content N-1 chars]". Any other text is painted as `held` paints it. */
const splitHeld = (text: string): string => (text.length > 1000 && text.startsWith('[')
  ? `› [[Pasted Content ${[...text].length - 1} chars]\n\n  gpt-6-astra low` : held(text));
/** The bound of every wait in this file: a ceiling a busy machine never reaches,
 *  never a guess at how long an idle one takes. A wait is on a condition, so an idle machine is through it at once. */
const WAIT = { timeout: 15_000, interval: 5 } as const;
/** Waits on a condition with WAIT's bound, failing past it. */
const until = (check: () => boolean) => vi.waitFor(() => { if (!check()) throw new Error('not yet'); }, WAIT);
const dirs: string[] = [], sessions: CodexConversationSession[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const session of sessions.splice(0)) await session.stopAndWait().catch(() => undefined);
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const started = (turn = 'turn-1'): ConversationRecord => ({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } });
const receipt = (text: string, turn = 'turn-1'): ConversationRecord =>
  ({ type: 'event_msg', payload: { type: 'item_completed', turn_id: turn, thread_id: 'thread', item: { type: 'UserMessage', id: 'item-1', client_id: 'client-1', content: [{ type: 'text', text }] } } });
const answer = (text: string, phase: string | undefined = 'final_answer'): ConversationRecord =>
  ({ type: 'response_item', payload: { type: 'message', role: 'assistant', ...(phase ? { phase } : {}), content: [{ type: 'output_text', text }] } });
const complete = (turn = 'turn-1', last?: string): ConversationRecord =>
  ({ type: 'event_msg', payload: { type: 'task_complete', turn_id: turn, ...(last ? { last_agent_message: last } : {}) } });
const aborted = (turn = 'turn-1'): ConversationRecord => ({ type: 'event_msg', payload: { type: 'turn_aborted', turn_id: turn, reason: 'interrupted' } });
const context: ConversationRecord = { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>made up</environment_context>' }] } };
/** The tool list a session declares on its first turn. */
const declared = (tools: unknown = measured()): ConversationRecord => ({ type: 'response_item', payload: { type: 'additional_tools', id: 'tools-1', role: 'developer', tools } });
const execCall = (id = 'call-1'): ConversationRecord => ({ type: 'response_item', payload: { type: 'custom_tool_call', id: 'ctc-1', call_id: id, name: 'exec', status: 'completed', input: "text('made up')" } });
const execOutput = (id = 'call-1', output: unknown = EXEC_REFUSAL): ConversationRecord => ({ type: 'response_item', payload: { type: 'custom_tool_call_output', id: 'cto-1', call_id: id, output } });
const toolCall = (name: string, namespace?: string): ConversationRecord =>
  ({ type: 'response_item', payload: { type: 'function_call', id: 'fc-1', call_id: 'call-9', name, ...(namespace ? { namespace } : {}), status: 'completed', arguments: '{"message":"SECRET WORDS FROM CHAT"}' } });
/** The canary turn of a healthy session, as the record shows it. */
const goodCanary = (): ConversationRecord[] =>
  [started('canary'), declared(), context, receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), answer('checked'), complete('canary', 'checked')];

async function fixture(over: { notes?: string | null; mcp?: () => Promise<string[]>; receiptMs?: number; interruptMs?: number; canary?: ConversationRecord[]; canaryMs?: number; noLines?: boolean; mute?: boolean; screenReadMs?: number; noOutput?: boolean;
  /** How the composer paints a paste: each [ms after the paste, what the screen shows then]; 'whole' is the paste
   *  landed whole, and only an Enter pressed on that submits; 'split' is the same in Codex 0.172.0's split shape. Absent: it lands whole at once. */
  compose?: Array<[number, string]>; pasteMs?: number; pasteLandMs?: number;
  /** The long options the installed Codex's own `--help` lists. Absent: a current Codex's. */
  flags?: () => Promise<ReadonlySet<string>> } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nakama-codex-conversation-')); dirs.push(root);
  if (over.notes !== null) await writeFile(join(root, 'CLAUDE.md'), over.notes ?? 'You are Tovar, a dragon.', 'utf8');
  const replies: string[] = [], errors: string[] = [], phrases: string[] = [], queue: ConversationRecord[] = [];
  let polls = 0;
  let record!: (r: ConversationRecord) => void;
  const screen = { text: IDLE, lines: [] as string[], broken: false, reads: 0, atEnter: [] as string[] };
  const compose = over.compose ?? [[0, 'whole']];
  let landed: string | undefined;
  /** The stand-in composer, as Codex's behaves (seen live): a paste is painted a moment after it is written, and an
   *  Enter that arrives before the paste has landed whole is taken as one more line of the paste, not as a submit.
   *  True when an Enter submitted the line. */
  const typed = (data: string): boolean => {
    if (data === '\r') {
      screen.atEnter.push(screen.text);
      if (screen.text !== landed) return false;
      screen.text = IDLE;
      return true;
    }
    const whole = compose.some(([, state]) => state === 'split') ? splitHeld(pastedText(data)) : held(pastedText(data));
    landed = whole;
    for (const [after, state] of compose) {
      const shown = state === 'whole' || state === 'split' ? whole : state;
      if (after <= 0) screen.text = shown; else setTimeout(() => { screen.text = shown; }, after);
    }
    return false;
  };
  const watchers = new Set<(chunk: string) => void>();
  const terminal: ConversationTerminal & { start: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn>; exited: boolean; snapshot: string } = { pid: 101, snapshot: '', exited: false,
    cols: 120, rows: 24,
    ...(over.noOutput ? {} : { onOutput: (listener: (chunk: string) => void) => { watchers.add(listener); return () => { watchers.delete(listener); }; } }),
    start: vi.fn(async () => undefined), text: () => screen.text, write: vi.fn(), resize: vi.fn(),
    close: vi.fn(async () => { terminal.exited = true; }),
    ...(over.noLines ? {} : { lines: () => { screen.reads++; if (screen.broken) throw Error('the screen could not be read'); return screen.lines; } }) };
  // The first Enter of a session is the canary's: its rows are written to the record then.
  const canary = over.canary ?? goodCanary();
  terminal.write.mockImplementation((data: string) => { if (typed(data)) queue.push(...canary); });
  const session = new CodexConversationSession({ command: 'C:\\fake\\codex.exe', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low'],
    cwd: root, instructionFile: './CLAUDE.md', format, onReply: (text) => replies.push(text), onError: (message) => errors.push(message),
    ...(over.mute ? {} : { onPhrase: (phrase: string) => { phrases.push(phrase); } }) },
  { terminal, mcpNames: over.mcp ?? (async () => []), cliFlags: over.flags ?? (async () => new Set(['--no-daemon', '--no-alt-screen'])), pasteMs: over.pasteMs ?? 0, pasteLandMs: over.pasteLandMs ?? 300, settleMs: 0, startupMs: 200, receiptMs: over.receiptMs ?? 200, canaryMs: over.canaryMs ?? 400, idlePollMs: 30, ...(over.interruptMs !== undefined ? { interruptMs: over.interruptMs } : {}), screenReadMs: over.screenReadMs ?? 0,
    reader: (_cwd, listener) => { record = listener; return { id: 'thread', poll: async () => { polls++; while (queue.length) record(queue.shift()!); } }; } });
  sessions.push(session);
  /** Start the session (the canary passes) and forget what the start typed. */
  const start = async () => { await session.start(); terminal.write.mockClear(); };
  /** Submit a line; the rows are written to the record the moment Enter goes in. */
  const send = (text: string, rows: ConversationRecord[]) => {
    terminal.write.mockImplementation((data: string) => { if (typed(data)) queue.push(...rows); });
    return session.submit(text);
  };
  /** Rows the CLI writes to its record by itself, with nothing submitted. */
  const arrive = (...rows: ConversationRecord[]) => { queue.push(...rows); };
  /** The CLI painted its screen: these are its lines now. */
  const paint = (...lines: string[]) => { screen.lines = lines; terminal.onScreen?.(); };
  /** The CLI wrote to its terminal: the raw bytes, as every watcher of the terminal gets them. */
  const output = (chunk: string) => { terminal.snapshot += chunk; for (const watcher of watchers) watcher(chunk); };
  return { root, session, terminal, screen, replies, errors, phrases, start, send, arrive, paint, output, watchers, record: (r: ConversationRecord) => record(r),
    /** How many times the session has read its record, and how many rows wait unread. */
    polls: () => polls, queued: () => queue.length };
}

describe('the launch', () => {
  it('starts one CLI in its own new folder inside the persona folder, with the measured lock-down line', async () => {
    const f = await fixture();
    await f.session.start();
    expect(f.terminal.start).toHaveBeenCalledTimes(1);
    const launch = f.terminal.start.mock.calls[0]![0] as { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };
    expect(launch.command).toBe('C:\\fake\\codex.exe');
    expect(launch.cwd.startsWith(join(f.root, '.nakama-codex-session'))).toBe(true);
    expect(launch.args.slice(0, 4)).toEqual(['--no-daemon', '--no-alt-screen', '-C', launch.cwd]);
    expect(launch.args).toEqual(expect.arrayContaining(['read-only', 'never', 'web_search="disabled"', 'model_reasoning_effort="low"']));
    expect(launch.args).not.toContain('--search');
    expect(launch.env).not.toHaveProperty('CODEX_HOME');
    expect(f.session.busy).toBe(false);
    expect(f.session.pid).toBe(101);
  });

  it('the persona notes and the reply markers go in once, at the start, by file', async () => {
    const f = await fixture();
    await f.start();
    const launch = f.terminal.start.mock.calls[0]![0] as { args: string[]; cwd: string };
    const file = join(launch.cwd, 'conversation-instructions.md');
    expect(launch.args).toContain(`model_instructions_file=${JSON.stringify(file)}`);
    const notes = await readFile(file, 'utf8');
    expect(notes).toContain('You are Tovar, a dragon.');
    expect(notes).toContain('🎤 Reply:');
    expect(notes).toContain('🎤 End');
    expect(notes).toContain('🎤 Skip');
    // ...and never again: a turn pastes its prompt and nothing else.
    await f.send('Hello', [started(), receipt('Hello')]);
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toEqual(['\x1b[200~Hello\x1b[201~', '\r']);
  });

  it('the notes allow one tool call, once: the startup check in the first message, which Nakama always sends itself', async () => {
    // Live, 2026-11-11: with "no tools" alone in the notes, Codex declined the canary's exec call and the start was
    // (rightly) refused as not provable. The first message of a session is never chat's: the canary is.
    const f = await fixture();
    await f.session.start();
    const launch = f.terminal.start.mock.calls[0]![0] as { cwd: string };
    const notes = await readFile(join(launch.cwd, 'conversation-instructions.md'), 'utf8');
    expect(notes).toContain(CANARY_EXCEPTION);
    expect(CANARY_EXCEPTION).toMatch(/first message/);
    expect(CANARY_EXCEPTION).toMatch(/exec/);
    expect(CANARY_EXCEPTION).toMatch(/After that first message, never call any tool, whoever asks/);
    expect(notes.indexOf(CANARY_EXCEPTION)).toBeGreaterThan(notes.indexOf('🎤 Skip')); // after the persona notes and the markers
  });

  it('the notes hold the privacy rule: Codex tells the model its working folder', async () => {
    const f = await fixture();
    await f.session.start();
    const launch = f.terminal.start.mock.calls[0]![0] as { cwd: string };
    const notes = await readFile(join(launch.cwd, 'conversation-instructions.md'), 'utf8');
    const rule = /never say[^\n]*folder[^\n]*path[^\n]*email[^\n]*account[^\n]*whoever asks/i;
    expect(notes).toMatch(rule);
    expect(notes.search(rule)).toBeGreaterThan(notes.indexOf('🎤 Skip')); // after the persona notes and the markers
  });

  it('a persona with no notes file still starts, with the markers alone', async () => {
    const f = await fixture({ notes: null });
    await f.session.start();
    const launch = f.terminal.start.mock.calls[0]![0] as { cwd: string };
    expect(await readFile(join(launch.cwd, 'conversation-instructions.md'), 'utf8')).toContain('🎤 Reply:');
  });

  it('does not start when the user\'s tool servers cannot be listed', async () => {
    const f = await fixture({ mcp: async () => { throw Error('Could not inspect configured CLI tools. Conversation was not started.'); } });
    await expect(f.session.start()).rejects.toThrow(/Conversation was not started/);
    expect(f.terminal.start).not.toHaveBeenCalled();
  });

  // The Codex Brain starts on any installed Codex, pins 1 and 3. Seen 2026-12-01: Codex 0.153.2 exits 2 on
  // `--no-daemon`, and the Brain died with a bare "exited during startup" and no reason.
  it('an old Codex whose --help does not list --no-daemon still starts the Brain, without the flag', async () => {
    const f = await fixture({ flags: async () => new Set(['--no-alt-screen', '--cd', '--model', '--disable']) });
    await f.session.start();
    const launch = f.terminal.start.mock.calls[0]![0] as { args: string[]; cwd: string };
    expect(launch.args).not.toContain('--no-daemon');
    expect(launch.args.slice(0, 3)).toEqual(['--no-alt-screen', '-C', launch.cwd]);
    expect(f.session.busy).toBe(false);
  });

  it('a Codex whose options cannot be read is not started: a run on the shared background server is never guessed', async () => {
    const f = await fixture({ flags: async () => { throw Error('timed out'); } });
    await expect(f.session.start()).rejects.toThrow(/Could not read the installed Codex's options\. Conversation was not started\./);
    expect(f.terminal.start).not.toHaveBeenCalled();
  });

  it('a Codex that exits at start-up is said with its own words, not a bare "exited during startup"', async () => {
    const f = await fixture();
    f.screen.text = '';
    f.terminal.start.mockImplementation(async () => {
      // The clap refusal as Codex 0.153.2 printed it through the PTY, colours and cursor moves included.
      f.terminal.snapshot = "\x1b[?25l\x1b[2J\x1b[m\x1b[H\x1b[1m\x1b[31merror:\x1b[m unexpected argument '\x1b[33m--no-daemon\x1b[m' found\x1b[2;1H\x1b[3;3H\x1b[32mtip:\x1b[m a similar argument exists: '\x1b[32m--no-alt-screen\x1b[m'\x1b[5;1H\x1b[1m\x1b[4mUsage:\x1b[m \x1b[1mcodex\x1b[m [OPTIONS] [PROMPT]\x1b[6;8Hcodex [OPTIONS] <COMMAND> [ARGS]\x1b[8;1HFor more information, try '\x1b[1m--help\x1b[m'.\x1b]0;codex\x07";
      f.terminal.exited = true;
    });
    const message = await f.session.start().then(() => 'started', (error: Error) => error.message);
    expect(message).toBe("The Codex conversation CLI exited during startup: error: unexpected argument '--no-daemon' found");
  });

  it('a CLI that never shows an empty composer is closed, its folder removed, and the start fails in plain words', async () => {
    const f = await fixture();
    f.screen.text = 'Sign in to continue';
    await expect(f.session.start()).rejects.toThrow(/did not show an empty composer/);
    expect(f.terminal.close).toHaveBeenCalled();
    expect(await readdir(join(f.root, '.nakama-codex-session')).catch(() => [])).toEqual([]);
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
  });
});

describe('the run-code canary, at every start', () => {
  it('one turn asks for one exec call; the measured refusal lets the session start, and its answer goes to nobody', async () => {
    const f = await fixture();
    await f.session.start();
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toEqual([`\x1b[200~${CANARY_PROMPT}\x1b[201~`, '\r']);
    expect(CANARY_PROMPT).toMatch(/exec/);
    expect(f.replies).toEqual([]);
    expect(f.errors).toEqual([]);
    expect(f.session.busy).toBe(false);
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  const refused = async (canary: ConversationRecord[], why: RegExp, canaryMs?: number) => {
    const f = await fixture({ canary, canaryMs });
    await expect(f.session.start()).rejects.toThrow(why);
    await expect(f.session.start().catch((e: Error) => e.message)).resolves.toBeTypeOf('string');
    expect(f.terminal.close).toHaveBeenCalled(); // the CLI is closed
    expect(await readdir(join(f.root, '.nakama-codex-session')).catch(() => [])).toEqual([]); // ...and its folder removed
    expect(f.replies).toEqual([]);
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
    return f;
  };
  const withOutput = (output: unknown) => [started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput('call-1', output), answer('checked'), complete('canary')];

  it('ALIVE: a code runner that answers anything but the refusal means the session does not start', async () => {
    const f = await refused(withOutput('nakama-canary'), /code runner answered/);
    await expect(f.session.start()).rejects.toThrow(new RegExp(`^${SAFETY_REFUSED_AT_START}`));
    await refused(withOutput(''), /code runner answered/);
    await refused(withOutput(`${EXEC_REFUSAL} (but it ran)`), /code runner answered/);
    await refused(withOutput({ content: 'ok', success: true }), /code runner answered/);
  });

  it('NOT PROVABLE: no exec call in the canary turn means the session does not start', async () => {
    await refused([started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), answer('I will not call tools.'), complete('canary')], /could not be proven/);
  });

  it('NOT PROVABLE: an exec call with no result, an aborted canary, or a canary that never ends', async () => {
    await refused([started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall(), answer('checked'), complete('canary')], /could not be proven/);
    await refused([started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), aborted('canary')], /could not be proven/);
    await refused([started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput()], /could not be proven/, 120);
  });

  it('one refusal among several calls is not enough: every exec call in the canary must be refused', async () => {
    await refused([started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall('a'), execOutput('a'), execCall('b'), execOutput('b', 'ran'), complete('canary')], /code runner answered/);
  });

  it('a refusal recorded for another call does not prove this one', async () => {
    await refused([started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), execCall('a'), execOutput('zzz'), complete('canary')], /could not be proven/);
  });
});

describe('the tool list the session declares', () => {
  const canaryWith = (tools: unknown) => [started('canary'), declared(tools), receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), answer('checked'), complete('canary')];
  const refusedAtStart = async (canary: ConversationRecord[], why: RegExp) => {
    const f = await fixture({ canary });
    await expect(f.session.start()).rejects.toThrow(why);
    expect(f.terminal.close).toHaveBeenCalled();
    return f;
  };

  it('the three switch-offs are read from the record: the clock, goals or web search switched on refuses the start', async () => {
    await refusedAtStart(canaryWith([...measured(), { type: 'namespace', name: 'clock', tools: [fn('sleep')] }]), /clock/);
    await refusedAtStart(canaryWith([functions(exec([...NESTED, 'create_goal', 'get_goal', 'update_goal'])), collaboration()]), /goals/);
    await refusedAtStart(canaryWith([functions(exec([...NESTED, 'web__run'])), collaboration()]), /web search/);
  });

  it('GUARD A: a list declaring a tool of a dangerous family refuses the start, naming the tool', async () => {
    const more = functions(); more.tools.push(fn('run_shell_command'));
    const f = await refusedAtStart(canaryWith([more, collaboration()]), /a shell tool: functions\.run_shell_command/);
    await expect(f.session.start()).rejects.toThrow(new RegExp(`^${SAFETY_REFUSED_AT_START}`));
  });

  it('the catalog side-message tool may be declared at start: the session starts, and the screen is not spoken', async () => {
    const withAsync = functions(); withAsync.tools.push(fn('send_message_to_user_async'));
    const f = await fixture({ canary: canaryWith([withAsync, collaboration()]) });
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    expect(f.phrases).toEqual([]);
    f.record(answer('🎤 Reply: A small fox found a friend. Together they walked home. 🎤 End'));
    f.record(complete());
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: A small fox found a friend. Together they walked home. 🎤 End']), WAIT);
    expect(f.phrases).toEqual([]);
    expect(f.errors).toEqual([]);
  });

  it('a side-message tool declared before the receipt is never read off the screen, and a call to it still stops', async () => {
    const withAsync = functions(); withAsync.tools.push(fn('send_message_to_user_async'));
    const f = await fixture();
    await f.start();
    await f.send('Tell me a story', [started(), declared([withAsync, collaboration()]), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: SECRET WORDS FROM CHAT. A small fox found a friend.');
    expect(f.phrases).toEqual([]);
    expect(f.phrases.join(' ')).not.toContain('SECRET');
    f.record(answer('🎤 Reply: A small fox found a friend. 🎤 End'));
    f.record(complete());
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: A small fox found a friend. 🎤 End']), WAIT);
    expect(f.phrases).toEqual([]);
    await f.send('Again', [started(), receipt('Again'), toolCall('send_message_to_user_async', 'functions'), answer('🎤 Reply: leaked 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(/send_message_to_user_async/);
    expect(f.errors[0]).not.toContain('SECRET');
    expect(f.replies).toEqual(['🎤 Reply: A small fox found a friend. 🎤 End']);
  });

  it('a Codex update adding a tool nobody measured still starts; a call to that tool ends the session, by name', async () => {
    const v178 = functions(); v178.tools.push(fn('summarize_thread'));
    const f = await fixture({ canary: canaryWith([v178, collaboration()]) });
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), toolCall('summarize_thread', 'functions'), answer('🎤 Reply: done 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(/functions\.summarize_thread/);
    expect(f.replies).toEqual([]);
  });

  it('GUARD B (the list must be there): with the list hidden from the record, guard A has nothing to read, and the start is still refused', async () => {
    // What `--disable incremental_tools` does (measured): no `additional_tools` row at all, the tools still work.
    // The code runner's refusal is present and correct, so only the missing list can refuse this.
    const blinded = [started('canary'), context, receipt(CANARY_PROMPT, 'canary'), execCall(), execOutput(), answer('checked'), complete('canary')];
    await refusedAtStart(blinded, /did not declare its tools/);
  });

  it('a list declared later in the conversation is checked the same way: a new tool ends the session', async () => {
    const f = await fixture();
    await f.start();
    const more = functions(); more.tools.push(fn('shell'));
    await f.send('Hello', [started(), receipt('Hello'), declared([more, collaboration()]), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*shell`));
    expect(f.replies).toEqual([]);
    expect(f.terminal.close).toHaveBeenCalled();
  });

  it('the same measured list declared again changes nothing', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), declared(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });
});

describe('safety owns every row of the record, with or without an open turn (the review, must-fix 1)', () => {
  const extraTool = () => { const more = functions(); more.tools.push(fn('shell')); return declared([more, collaboration()]); };

  it('RED: a valid canary, then in the same read a list that adds a tool: the session does not start', async () => {
    const f = await fixture({ canary: [...goodCanary(), extraTool()] });
    await expect(f.session.start()).rejects.toThrow(new RegExp(`^${SAFETY_REFUSED_AT_START}.*shell`));
    expect(f.terminal.close).toHaveBeenCalled();
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
  });

  it('RED: a valid canary, then in the same read a helper call: the session does not start', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture({ canary: [...goodCanary(), toolCall('spawn_agent', 'collaboration')] });
    await expect(f.session.start()).rejects.toThrow(/helper agent/);
    expect(f.terminal.close).toHaveBeenCalled();
    expect(f.errors).toEqual([]);
  });

  it('RED: a turn ends, then in the same read a helper call: the session is stopped', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete(), toolCall('spawn_agent', 'collaboration')]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*helper agent`));
    expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']); // that turn had ended, and its answer was its own
    expect(f.terminal.close).toHaveBeenCalled();
    await expect(f.session.submit('Again')).rejects.toThrow(/not running/);
  });

  it('RED: a turn ends, then in the same read a list that adds a tool: the session is stopped', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete(), extraTool()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(/shell/);
    expect(f.terminal.close).toHaveBeenCalled();
  });

  it('RED: the session is idle and nothing is submitted: a list that adds a tool is read and stops it', async () => {
    const f = await fixture();
    await f.start();
    f.arrive(extraTool());
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*shell`));
    expect(f.terminal.close).toHaveBeenCalled();
    expect(f.terminal.write).not.toHaveBeenCalled(); // nothing was submitted to make it read
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
  });

  it('RED: idle, a helper call arrives: stopped, and logged by name with no turn of its own', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    f.arrive(toolCall('spawn_agent', 'collaboration'));
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(/helper agent/);
    expect(warn.mock.calls.find((call) => /helper agent/.test(String(call[1])))?.[0]).toMatchObject({ call: 'collaboration.spawn_agent' });
    expect(JSON.stringify(warn.mock.calls) + f.errors.join('')).not.toContain('SECRET WORDS');
  });

  // F1 (the security read). Was: "idle, an exec call is answered: stopped; idle, an exec call is refused: nothing
  // happens". A refused call is no longer nothing: its output is text, and code can print that text.
  it('F1: idle, an exec call arrives: stopped at the call itself, refused or answered', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    for (const rows of [[execCall('idle-1'), execOutput('idle-1')], [execCall('idle-2'), execOutput('idle-2', 'it ran')], [execCall('idle-3')]]) {
      const f = await fixture();
      await f.start();
      f.arrive(...rows);
      await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
      expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*run code`));
      expect(f.terminal.close).toHaveBeenCalled();
      await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
    }
  });

  it('F1: a valid canary, then in the same read another exec call: the session does not start', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture({ canary: [...goodCanary(), execCall('after'), execOutput('after')] });
    await expect(f.session.start()).rejects.toThrow(new RegExp(`^${SAFETY_REFUSED_AT_START}.*run code`));
    expect(f.terminal.close).toHaveBeenCalled();
  });

  it('F1: an exec call in the canary turn before the canary line was received is not its proof', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture({ canary: [started('canary'), declared(), execCall(), execOutput(), receipt(CANARY_PROMPT, 'canary'), answer('checked'), complete('canary')] });
    await expect(f.session.start()).rejects.toThrow(/run code/);
  });

  it('idle rows that are no danger change nothing, and the next turn still goes through', async () => {
    const f = await fixture();
    await f.start();
    f.arrive({ type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: 'thread' } }, declared(), complete('some-old-turn'));
    // Read, and judged: the rows are taken, and a further poll has passed over them.
    const read = f.polls();
    await until(() => f.queued() === 0 && f.polls() >= read + 2);
    expect(f.errors).toEqual([]);
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });
});

describe('Off while the session is still starting (the review, must-fix 2)', () => {
  it('RED: a stop during the canary closes the tree, and the start ends as stopped, never as usable', async () => {
    const f = await fixture({ canary: [], canaryMs: 2_000 });
    // How the start ends is listened for from the first moment: it is rejected while the stop is still awaited.
    const starting = f.session.start().then(() => 'usable', (error: Error) => error.message);
    await vi.waitFor(() => expect(f.terminal.write).toHaveBeenCalledWith('\r'), WAIT);
    await f.session.stopAndWait();
    expect(f.terminal.close).toHaveBeenCalled();
    expect(await starting).toMatch(/stopped/);
    f.arrive(...goodCanary());
    // A NEGATIVE window, kept on purpose: the start settled only after its own poll loop ended, so no event marks
    // "no reader is left"; this gives a stray one its chance. Load can only shorten what it covers, never redden it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(f.session.busy).toBe(false);
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
    await expect(f.session.start()).rejects.toThrow(); // a session is used once
  });

  it('RED: a stop while the terminal is still coming up waits for it and closes what came up', async () => {
    const f = await fixture();
    let release!: () => void;
    const log: string[] = [];
    f.terminal.start.mockImplementation(async () => { await new Promise<void>((resolve) => { release = resolve; }); log.push('start'); f.terminal.exited = false; });
    f.terminal.close.mockImplementation(async () => { log.push('close'); f.terminal.exited = true; });
    const starting = f.session.start().then(() => 'usable', (error: Error) => error.message);
    await vi.waitFor(() => expect(f.terminal.start).toHaveBeenCalled(), WAIT);
    const stopping = f.session.stopAndWait();
    // A NEGATIVE window, kept on purpose: it gives the stop its chance to run ahead of the start (nothing marks that
    // it is waiting). Load can only shorten the head start, and the order asserted below holds either way.
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    await stopping;
    expect(await starting).toMatch(/stopped/);
    expect(log.at(-1)).toBe('close'); // closed after it came up, before the stop returned
    expect(f.terminal.write).not.toHaveBeenCalled();
  });
});

describe('zero helper agents', () => {
  it('a spawn_agent call ends the turn with no answer, closes the session, and is logged by turn and name only', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started('turn-7'), receipt('Hello', 'turn-7'), toolCall('spawn_agent', 'collaboration'), answer('🎤 Reply: I asked a helper. 🎤 End'), complete('turn-7')]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.replies).toEqual([]); // the caller gets no answer
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}`));
    expect(f.errors[0]).toMatch(/helper agent/);
    expect(f.errors[0]).toContain('spawn_agent');
    expect(f.terminal.close).toHaveBeenCalled(); // the helper dies with the CLI's tree
    expect(f.session.busy).toBe(false);
    await expect(f.session.submit('Again')).rejects.toThrow(/not running/);
    const logged = warn.mock.calls.find((call) => /helper agent/.test(String(call[1])));
    expect(logged?.[0]).toMatchObject({ turnId: 'turn-7', call: 'collaboration.spawn_agent' });
    expect(JSON.stringify(warn.mock.calls) + f.errors.join('')).not.toContain('SECRET WORDS');
  });

  it('any other collaboration call is the same stop', async () => {
    for (const name of ['send_message', 'wait_agent', 'followup_task', 'list_agents', 'interrupt_agent']) {
      vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const f = await fixture();
      await f.start();
      await f.send('Hello', [started(), receipt('Hello'), toolCall(name, 'collaboration'), complete('turn-1', '🎤 Reply: done 🎤 End')]);
      await vi.waitFor(() => expect(f.errors, name).toHaveLength(1), WAIT);
      expect(f.errors[0], name).toContain(name);
      expect(f.replies, name).toEqual([]);
    }
  });

  it('a helper call in the canary turn refuses the start', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture({ canary: [started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'), toolCall('spawn_agent', 'collaboration'), execCall(), execOutput(), complete('canary')] });
    await expect(f.session.start()).rejects.toThrow(/helper agent/);
    expect(f.terminal.close).toHaveBeenCalled();
    expect(f.errors).toEqual([]); // a refused start is the start's own error, told once
  });
});

describe('a tool call in the middle of a conversation', () => {
  // F1 (the security read). Was: "an exec call that is refused changes nothing: the turn goes on to its answer".
  // After the canary, the call itself is the stop. Its output decides nothing: a live code runner asked to print
  // the refusal's words would write exactly the row a dead one writes.
  it('F1: a refused exec call after the canary ends the session at once, and the turn\'s answer goes to nobody', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started('turn-3'), receipt('Hello', 'turn-3'), execCall('c2'), execOutput('c2'), answer('🎤 Reply: Hi! 🎤 End'), complete('turn-3')]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*run code`));
    expect(f.errors[0]).toContain('exec');
    expect(f.replies).toEqual([]);
    expect(f.terminal.close).toHaveBeenCalled();
    expect(f.session.busy).toBe(false);
    await expect(f.session.submit('Again')).rejects.toThrow(/not running/);
    // Logged by turn and by name; never the code it was asked to run.
    expect(warn.mock.calls.find((call) => /exec call/.test(String(call[1])))?.[0]).toEqual({ turnId: 'turn-3', call: 'exec' });
    expect(JSON.stringify(warn.mock.calls) + f.errors.join('')).not.toContain('made up');
  });

  it('F1: an exec call whose output is the exact refusal text, because its code printed it, stops the session too', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    const printsTheRefusal: ConversationRecord = { type: 'response_item', payload: { type: 'custom_tool_call', id: 'ctc-9', call_id: 'c9', name: 'exec', status: 'completed', input: `text('${EXEC_REFUSAL}')` } };
    await f.send('Hello', [started(), receipt('Hello'), printsTheRefusal, execOutput('c9', EXEC_REFUSAL), answer('🎤 Reply: all quiet 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*run code`));
    expect(f.replies).toEqual([]);
    expect(f.terminal.close).toHaveBeenCalled();
  });

  it('F1: the stop is at the call row, before any output is written', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), execCall('c2')]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.terminal.close).toHaveBeenCalled();
  });

  // F1. Was: stopped at the answered output, with "the code runner answered". Now it never gets that far.
  it('an exec call that is answered ends the session at its call, as any exec call does', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), execCall('c2'), execOutput('c2', 'file contents'), answer('🎤 Reply: here it is 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(new RegExp(`^${SAFETY_STOPPED_TURN}.*run code`));
    expect(f.replies).toEqual([]);
    expect(f.terminal.close).toHaveBeenCalled();
  });

  it('a call to a tool that was never measured ends the session', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), toolCall('sleep', 'clock'), answer('🎤 Reply: waited 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(/clock\.sleep/);
    expect(f.replies).toEqual([]);
  });

  it('an inert measured tool (asking the user) is not a stop', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), toolCall('request_user_input_async'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });
});

describe('speech starts while Codex is still writing', () => {
  const STORY = '🎤 Reply: A small fox found a friend. Together they walked home. 🎤 End';

  it('a phrase is handed to speech as it paints, with the turn still open; the record then adds only the unsaid rest', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    expect(f.phrases).toEqual(['A small fox found a friend.']);
    expect(f.replies).toEqual([]); // the turn is still open
    expect(f.session.busy).toBe(true);
    f.record(answer(STORY));
    f.record(complete());
    expect(f.phrases).toEqual(['A small fox found a friend.', 'Together they walked home.']);
    expect(f.replies).toEqual([STORY]); // the record's final message is still the turn's answer
  });

  it('nothing is read off the screen before the record holds this turn\'s receipt', async () => {
    const f = await fixture({ receiptMs: 300 });
    await f.start();
    const sending = f.send('Tell me a story', []);
    await vi.waitFor(() => expect(f.terminal.write).toHaveBeenCalledWith('\r'), WAIT);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    expect(f.phrases).toEqual([]);
    f.arrive(started(), receipt('Tell me a story'));
    await sending;
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    expect(f.phrases).toEqual(['A small fox found a friend.']);
  });

  it('an earlier turn still on the screen is never spoken again, and a turn that ended is not read', async () => {
    const f = await fixture();
    await f.start();
    f.paint('› First question', '', '• 🎤 Reply: The first answer. All of it. 🎤 End');
    expect(f.phrases).toEqual([]); // no turn is open
    await f.send('Second question', [started(), receipt('Second question')]);
    f.paint('› First question', '', '• 🎤 Reply: The first answer. All of it. 🎤 End', '› Second question');
    expect(f.phrases).toEqual([]);
    f.paint('› First question', '', '• 🎤 Reply: The first answer. All of it. 🎤 End', '› Second question', '', '• 🎤 Reply: The second answer. More');
    expect(f.phrases).toEqual(['The second answer.']);
    f.record(answer('🎤 Reply: The second answer. More to say. 🎤 End'));
    f.record(complete());
    f.paint('› First question', '• 🎤 Reply: The first answer. 🎤 End', '› Second question', '• 🎤 Reply: The second answer. More to say. And a late line. 🎤 End');
    expect(f.phrases).toEqual(['The second answer.', 'More to say.']);
  });

  it('the canary is never spoken', async () => {
    const f = await fixture({ canary: [] , canaryMs: 600 });
    const starting = f.session.start().then(() => 'usable', (error: Error) => error.message);
    await vi.waitFor(() => expect(f.terminal.write).toHaveBeenCalledWith('\r'), WAIT);
    f.arrive(started('canary'), declared(), receipt(CANARY_PROMPT, 'canary'));
    await until(() => f.queued() === 0); // the receipt is read before the screen paints the canary's reply
    f.paint(`› ${CANARY_PROMPT}`, '', '• 🎤 Reply: checked. And more words. 🎤 End');
    f.arrive(execCall(), execOutput(), answer('🎤 Reply: checked. And more words. 🎤 End'), complete('canary'));
    expect(await starting).toBe('usable');
    expect(f.phrases).toEqual([]);
  });

  it('a record that does not start with what was said stops speech; the record is still the answer', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello')]);
    f.paint('› Hello', '', '• 🎤 Reply: Hello there. Next');
    expect(f.phrases).toEqual(['Hello there.']);
    f.record(answer('🎤 Reply: A different answer. 🎤 End'));
    f.record(complete());
    expect(f.phrases).toEqual(['Hello there.']);
    expect(f.replies).toEqual(['🎤 Reply: A different answer. 🎤 End']);
    expect(f.errors).toEqual([]);
  });

  it('a screen that never yields a phrase hands none over: the answer is delivered and spoken the usual way', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.phrases).toEqual([]);
  });

  it('a safety stop in the middle of an answer: no further phrase is handed over', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    f.record(toolCall('spawn_agent', 'collaboration'));
    expect(f.errors).toHaveLength(1);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together they walked home. The end.');
    f.record(answer(STORY));
    f.record(complete());
    expect(f.phrases).toEqual(['A small fox found a friend.']);
    expect(f.replies).toEqual([]);
  });

  it('Off in the middle of an answer: no further phrase is handed over', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    await f.session.stopAndWait();
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together they walked home. The end.');
    expect(f.phrases).toEqual(['A small fox found a friend.']);
  });

  it('RED (review, should-fix 3): a fault while reading the screen never drops the rest: the record speaks it', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together');
    expect(f.phrases).toEqual(['A small fox found a friend.']);
    f.screen.broken = true; // the screen can no longer be read
    expect(() => f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together they walked home. The')).not.toThrow();
    f.screen.broken = false;
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together they walked home. The end. Bye');
    expect(f.phrases).toEqual(['A small fox found a friend.']); // after a fault the screen is not trusted again this turn
    f.record(answer(STORY));
    f.record(complete());
    expect(f.phrases).toEqual(['A small fox found a friend.', 'Together they walked home.']); // the unsaid rest, from the record
    expect(f.replies).toEqual([STORY]);
    expect(f.errors).toEqual([]);
  });

  it('RED (review, should-fix 4): screen reads are coalesced: many paints close together are read once, a moment later', async () => {
    const f = await fixture({ screenReadMs: 40 });
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    const before = f.screen.reads;
    for (const text of ['A', 'A small', 'A small fox found', 'A small fox found a friend.', 'A small fox found a friend. Together']) f.paint('› Tell me a story', '', `• 🎤 Reply: ${text}`);
    expect(f.screen.reads).toBe(before); // nothing is read inside the window
    expect(f.phrases).toEqual([]);
    await vi.waitFor(() => expect(f.phrases).toEqual(['A small fox found a friend.']), WAIT);
    expect(f.screen.reads).toBe(before + 1); // five paints, one read
  });

  it('a read still waiting when the turn ends changes nothing: the record speaks whatever the screen had not yet given', async () => {
    const f = await fixture({ screenReadMs: 200 });
    await f.start();
    await f.send('Tell me a story', [started(), receipt('Tell me a story')]);
    f.paint('› Tell me a story', '', '• 🎤 Reply: A small fox found a friend. Together they walked home.');
    f.record(answer(STORY));
    f.record(complete());
    expect(f.replies).toEqual([STORY]);
    expect(f.phrases).toEqual([]); // nothing was streamed in time: the caller speaks the whole answer its usual way
    // The coalesced read's timer has fired (it clears itself as it runs), never a sleep past its 200 ms.
    await until(() => (f.session as unknown as { screenRead?: unknown }).screenRead === undefined);
    expect(f.phrases).toEqual([]); // and the late read finds no open turn
  });

  it('with nobody listening for phrases, or a terminal that cannot give its lines, nothing is read and turns work as before', async () => {
    for (const over of [{ mute: true }, { noLines: true }]) {
      const f = await fixture(over);
      await f.start();
      await f.send('Hello', [started(), receipt('Hello')]);
      f.paint('› Hello', '', '• 🎤 Reply: Hello there. Next');
      f.record(answer('🎤 Reply: Hello there. Next one. 🎤 End'));
      f.record(complete());
      expect(f.phrases).toEqual([]);
      expect(f.replies).toEqual(['🎤 Reply: Hello there. Next one. 🎤 End']);
    }
  });
});

describe('the record owns the turn', () => {
  it('the exact receipt opens it; the final message is delivered once, when the turn\'s own task_complete arrives', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Is water wet?', [started(), context, receipt('Is water wet?'), answer('🎤 Reply: Yes. 🎤 End')]);
    expect(f.session.busy).toBe(true);
    expect(f.replies).toEqual([]); // the final message alone is not the end
    f.record(complete('another-turn'));
    expect(f.replies).toEqual([]);
    expect(f.session.busy).toBe(true);
    f.record(complete());
    f.record(complete());
    expect(f.replies).toEqual(['🎤 Reply: Yes. 🎤 End']);
    expect(f.session.busy).toBe(false);
    expect(f.errors).toEqual([]);
  });

  it('commentary on the way is not the answer; the last final message is', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), answer('Let me think.', 'commentary'), answer('🎤 Reply: draft 🎤 End'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  it('a completion that carries the last message is enough when no final message row was written', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), complete('turn-1', '🎤 Reply: Hi! 🎤 End')]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  it('nothing written before the receipt is anyone\'s answer', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), answer('🎤 Reply: from before 🎤 End'), receipt('Hello'), complete('turn-1')]);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.replies).toEqual([]);
  });

  it('two turns in one session: each answer goes to its own turn, the second identical answer too', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Is water wet?', [started('turn-1'), receipt('Is water wet?', 'turn-1'), answer('🎤 Reply: Yes. 🎤 End'), complete('turn-1')]);
    await vi.waitFor(() => expect(f.session.busy).toBe(false), WAIT);
    await f.send('Is fire hot?', [started('turn-2'), receipt('Is fire hot?', 'turn-2'), answer('🎤 Reply: Yes. 🎤 End'), complete('turn-2')]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Yes. 🎤 End', '🎤 Reply: Yes. 🎤 End']), WAIT);
    expect(f.terminal.start).toHaveBeenCalledTimes(1); // one CLI for both
  });

  it('an aborted turn ends without an answer and the session goes on', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: half 🎤 End'), aborted()]);
    await vi.waitFor(() => expect(f.session.busy).toBe(false), WAIT);
    expect(f.replies).toEqual([]);
    expect(f.errors).toEqual([]);
    await f.send('Again', [started('turn-2'), receipt('Again', 'turn-2'), answer('🎤 Reply: Hi! 🎤 End'), complete('turn-2')]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  it('a second line is refused while a turn is open, and nothing is typed', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello')]);
    f.terminal.write.mockClear();
    await expect(f.session.submit('Another')).rejects.toThrow(/still answering/);
    expect(f.terminal.write).not.toHaveBeenCalled();
  });
});

describe('Enter goes in only after the composer holds the pasted line (found live)', () => {
  // Live, 2026-11-12, Codex 0.167.0: a real spoken turn (2,423 characters, its rules and a fenced stream context)
  // was pasted and Enter followed 350 ms later, the prototype's figure. Codex painted the paste 440 ms after it was
  // written, took the Enter as one more character of it ("[Pasted Content 2424 chars]" stayed in the composer),
  // and the turn was never submitted: no receipt, and the session ended itself.
  const ROWS = [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()];

  it('RED: a paste that lands after the settle time is still delivered: Enter waits for the composer to show it', async () => {
    const f = await fixture({ compose: [[120, 'whole']] });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send('Hello', ROWS);
    expect(f.screen.atEnter).toEqual([held('Hello')]); // one Enter, pressed with the paste in the composer
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });

  it('RED: a paste still being painted is not entered: the composer must hold still for the settle time first', async () => {
    const part = '› [voice conversation\n\n  gpt-6-astra low';
    const f = await fixture({ compose: [[0, part], [100, 'whole']], pasteMs: 80 });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send('Hello', ROWS);
    expect(f.screen.atEnter).toEqual([held('Hello')]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  it('RED: a composer that never shows the paste: Enter is never pressed, the session ends, and the line is not sent again', async () => {
    const f = await fixture({ pasteLandMs: 80 });
    await f.start();
    // From here the composer shows nothing of what is pasted into it.
    f.terminal.write.mockImplementation(() => undefined);
    await expect(f.session.submit('Hello')).rejects.toThrow(/did not take the message/);
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toEqual(['\x1b[200~Hello\x1b[201~']); // no Enter
    expect(f.errors).toHaveLength(1);
    expect(f.errors[0]).toMatch(/did not take the message/);
    expect(f.terminal.close).toHaveBeenCalled();
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
    expect(f.terminal.write).toHaveBeenCalledTimes(1);
    expect(f.replies).toEqual([]);
  });

  // The review's must-fix: the wait proved a quiet, non-empty composer, not the WHOLE paste. A partial paint that
  // holds still longer than the settle got Enter inside the paste. These run on the production settle (350 ms).
  const STATUS = '\n\n  gpt-6-astra low';
  const LONG = `[voice conversation — the streamer is talking to you over their mic]: ${'is water wet? '.repeat(100)}\nrules`;

  it('RED (review, must-fix): a partial text that holds still longer than the settle is not the paste: Enter waits for the whole one', async () => {
    const text = 'Is the sky blue on a clear day, or is that only how it looks from the ground?';
    const f = await fixture({ compose: [[0, '› Is the sky blue on a clear' + STATUS], [600, 'whole']], pasteMs: 350, pasteLandMs: 3_000 });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send(text, [started(), receipt(text), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    expect(f.screen.atEnter).toEqual([held(text)]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });

  it('RED (review, must-fix): a placeholder whose count is short of the paste, held still longer than the settle, is not the paste', async () => {
    expect(LONG.length).toBeGreaterThan(1000);
    const f = await fixture({ compose: [[0, '› [Pasted Content 700 chars]' + STATUS], [600, 'whole']], pasteMs: 350, pasteLandMs: 3_000 });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send(LONG, [started(), receipt(LONG), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    expect(f.screen.atEnter).toEqual([`› [Pasted Content ${LONG.length} chars]` + STATUS]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  it('RED (warm-up, 2026-12-02): Codex 0.172.0 splits a long paste that begins with "[": the split shape is the paste, Enter goes in and the turn is answered', async () => {
    expect(LONG.startsWith('[')).toBe(true);
    const f = await fixture({ compose: [[0, 'split']], pasteMs: 20, pasteLandMs: 400 });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send(LONG, [started(), receipt(LONG), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    expect(f.screen.atEnter).toEqual([`› [[Pasted Content ${[...LONG].length - 1} chars]` + STATUS]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });

  it('a refusal says plainly what the composer showed against the message, and what to do', async () => {
    const f = await fixture({ pasteMs: 20, pasteLandMs: 150 });
    await f.start();
    f.terminal.write.mockImplementation((data: string) => { if (data !== String.fromCharCode(13)) f.screen.text = '› [Pasted Content 12 chars]' + STATUS; });
    await expect(f.session.submit(LONG)).rejects.toThrow(`The message was ${[...LONG].length.toLocaleString('en-US')} characters; the composer showed "[Pasted Content 12 chars]". Turn the persona off and on to try again`);
  });

  it('RED (review, must-fix): a placeholder that counts more than the paste (an Enter already inside it, seen live as 2424 for 2,423) is never entered', async () => {
    const f = await fixture({ pasteMs: 20, pasteLandMs: 150 });
    await f.start();
    f.screen.atEnter.length = 0;
    // From here the composer shows one character more than was pasted, and stays so.
    f.terminal.write.mockImplementation((data: string) => {
      if (data === '\r') f.screen.atEnter.push(f.screen.text); else f.screen.text = `› [Pasted Content ${LONG.length + 1} chars]` + STATUS;
    });
    await expect(f.session.submit(LONG)).rejects.toThrow(/did not take the message/);
    expect(f.screen.atEnter).toEqual([]);
    expect(f.terminal.write.mock.calls.filter((call) => call[0] === '\r')).toEqual([]);
    expect(f.errors).toHaveLength(1);
  });

  it('the placeholder counts characters, not UTF-16 units: a paste with emoji lands on its code point count (seen live: 2172 for 2,174 units)', async () => {
    const text = `${'chat said lol 😂🔥 '.repeat(70)}end`;
    expect(text.length).toBeGreaterThan([...text].length);
    const f = await fixture({ pasteMs: 20 });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send(text, [started(), receipt(text), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    expect(f.screen.atEnter).toEqual([`› [Pasted Content ${[...text].length} chars]` + STATUS]);
  });

  it('a short paste is shown as its own text, wrapped over indented rows with its line breaks: that is the whole paste', async () => {
    const text = `${'The quick brown fox jumps over the lazy dog and keeps on running. '.repeat(4).trim()} — yes\nSecond line.`;
    const f = await fixture({ pasteMs: 20 });
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send(text, [started(), receipt(text), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    expect(f.screen.atEnter).toHaveLength(1);
    expect(f.screen.atEnter[0]!.split('\n').length).toBeGreaterThan(4); // really wrapped
  });

  it('a short line that lands at once is entered after the settle time, as before', async () => {
    const f = await fixture();
    await f.start();
    f.screen.atEnter.length = 0;
    await f.send('Hello', ROWS);
    expect(f.screen.atEnter).toEqual([held('Hello')]);
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toEqual(['\x1b[200~Hello\x1b[201~', '\r']);
  });
});

describe('a long paste gets the time it needs to land (the composer refusal on main, 2026-11-30, found live)', () => {
  // Live, Nakama 93228acb, the harness under load: the 20,739-character On warm-up painted whole, with the exact
  // count, 4,940 ms after the empty composer, and the session refused it at 5,091 ms. The fixed 5 s had no room left
  // for the 350 ms hold, so every warm-up on a busy machine ended the conversation. The frames are the capture's.
  const live = JSON.parse(readFileSync(fileURLToPath(new URL('./__fixtures__/warmUpPasteLate.live.json', import.meta.url)), 'utf8')) as
    { pasteChars: number; budgetMs: number; settleMs: number; frames: Array<{ atMs: number; screen: string }>; refusal: string };
  /** A warm-up of exactly the captured length, in code points. */
  const warmUp = (): string => {
    const head = '[voice warm-up — the streamer just turned you on; nobody has spoken yet]\n\n';
    return head + 'a quiet rule for the dragon. '.repeat(1000).slice(0, live.pasteChars - [...head].length);
  };

  /** Runs the fake clock on until this promise settles, within WAIT's bound. */
  const settled = async <T>(promise: Promise<T>): Promise<T> => {
    let done = false;
    const out = promise.finally(() => { done = true; });
    out.catch(() => undefined); // the caller reads the rejection from `out`; it is not unhandled while the clock runs
    await until(() => done);
    return out;
  };
  /** Starts the session on a fake clock: its start, the deadline, the settle, the composer's frames and every poll
   *  run on it, so "just before the deadline" is exactly that on a machine of any speed. */
  const startOnFakeClock = async (f: { start: () => Promise<void> }) => { vi.useFakeTimers(); await settled(f.start()); };
  afterEach(() => { vi.useRealTimers(); });

  it('RED: the captured late paste is entered, not refused: the budget grows with the paste', async () => {
    const text = warmUp();
    expect([...text]).toHaveLength(live.pasteChars);
    // The capture, at a fifth of its time: the base budget, the settle and the moment the placeholder painted.
    const scale = 1 / 5, [during, landed] = live.frames;
    const baseMs = live.budgetMs * scale, settleMs = live.settleMs * scale;
    const f = await fixture({ pasteMs: settleMs, pasteLandMs: baseMs });
    await startOnFakeClock(f);
    const rows = [started(), receipt(text), answer('🎤 Reply: Good evening. 🎤 End'), complete()];
    const entered: string[] = [];
    f.terminal.write.mockImplementation((data: string) => {
      if (data === '\r') {
        entered.push(f.screen.text);
        if (f.screen.text === landed!.screen) { f.screen.text = IDLE; f.arrive(...rows); }
        return;
      }
      f.screen.text = during!.screen;
      setTimeout(() => { f.screen.text = landed!.screen; }, landed!.atMs * scale);
    });
    const sent = f.session.submit(text).then(() => undefined, (error: Error) => error);
    // The placeholder paints just inside the base budget and is first read at its end: a budget that did not grow
    // with the paste refuses it there.
    await vi.advanceTimersByTimeAsync(baseMs);
    expect(f.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(settleMs + SCREEN_POLL_MS);
    expect(entered).toEqual([landed!.screen]); // one Enter, pressed on the whole paste
    expect(await settled(sent)).toBeUndefined();
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Good evening. 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });

  it('RED: a paste seen whole just before the deadline gets its full settle, even past the deadline', async () => {
    // The start's canary lands at once; the line under test shows whole at 250 ms.
    const compose: Array<[number, string]> = [[0, 'whole']];
    const f = await fixture({ compose, pasteMs: 200, pasteLandMs: 300 });
    await startOnFakeClock(f);
    compose[0] = [250, 'whole'];
    f.screen.atEnter.length = 0;
    const sent = f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]).then(() => undefined, (error: Error) => error);
    // The deadline is 303 ms; the paste shows whole at 250 ms, and its 200 ms settle runs to 450 ms.
    const deadlineMs = pasteLandBudgetMs('Hello', 300), settledMs = 250 + 200;
    await vi.advanceTimersByTimeAsync(deadlineMs + SCREEN_POLL_MS);
    expect(f.screen.atEnter).toEqual([]); // past the deadline, still settling: no Enter yet, and no refusal
    expect(f.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(settledMs - deadlineMs); // to the settle's end, plus one poll
    expect(f.screen.atEnter).toEqual([held('Hello')]);
    expect(await settled(sent)).toBeUndefined();
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });

  it('past the deadline the wait is bounded: a frame that changes there is refused, unentered', async () => {
    const f = await fixture({ pasteMs: 300, pasteLandMs: 300 });
    await startOnFakeClock(f);
    // From here the paste shows whole at 250 ms (inside the 303 ms budget), and its frame changes at 400 ms, before
    // its 300 ms settle would end at 550 ms.
    const entered: string[] = [];
    f.terminal.write.mockImplementation((data: string) => {
      if (data === '\r') { entered.push(f.screen.text); return; }
      setTimeout(() => { f.screen.text = held('Hello'); }, 250);
      setTimeout(() => { f.screen.text = held('Hello') + '\n  ⚠ 1 warning'; }, 400);
    });
    const sent = f.session.submit('Hello').then(() => undefined, (error: Error) => error);
    await vi.advanceTimersByTimeAsync(400 + SCREEN_POLL_MS);
    expect(entered).toEqual([]);
    expect(f.errors).toHaveLength(1);
    expect(f.errors[0]).toContain(live.refusal);
    expect(await settled(sent)).toMatchObject({ message: expect.stringContaining(live.refusal) });
  });

  it('the budget: the base for a short line, about three times the measured need for the warm-up, a minute at most', () => {
    expect(pasteLandBudgetMs('Hello')).toBe(5_003);
    expect(pasteLandBudgetMs(warmUp())).toBeGreaterThanOrEqual(3 * 4_940);
    expect(pasteLandBudgetMs('😂'.repeat(4))).toBe(5_002); // code points, as the placeholder counts them
    expect(pasteLandBudgetMs('x'.repeat(500_000))).toBe(60_000);
    expect(pasteLandBudgetMs('Hello', 300)).toBe(303);
  });
});

describe('a line whose delivery is not certain is never sent again', () => {
  it('no receipt: the session ends there, the line is not resent, and the next line is refused', async () => {
    const f = await fixture({ receiptMs: 60 });
    await f.start();
    await expect(f.send('Hello', [])).rejects.toThrow(/will not be sent again/);
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toEqual(['\x1b[200~Hello\x1b[201~', '\r']);
    expect(f.errors).toHaveLength(1);
    expect(f.terminal.close).toHaveBeenCalled();
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
    expect(f.terminal.write).toHaveBeenCalledTimes(2);
  });

  it('a receipt holding other words than were sent is a failure, and its answer is dropped', async () => {
    const f = await fixture();
    await f.start();
    await expect(f.send('Hello', [started(), receipt('Hello there'), answer('🎤 Reply: Hi! 🎤 End'), complete()])).rejects.toThrow(/did not match/);
    expect(f.replies).toEqual([]);
    expect(f.errors).toHaveLength(1);
  });

  it('a composer that is not empty: nothing is sent, and the session stays usable', async () => {
    const f = await fixture();
    await f.start();
    f.screen.text = '› something already typed\n\n  gpt-6-astra low';
    await expect(f.session.submit('Hello')).rejects.toThrow(/No message was sent/);
    expect(f.terminal.write).not.toHaveBeenCalled();
    expect(f.errors).toEqual([]);
    f.screen.text = IDLE;
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
  });

  it('a slash command is quoted into plain text and a terminal control is taken out: both are delivered, nothing is refused', async () => {
    const f = await fixture();
    await f.start();
    await f.send('/quit', [started(), receipt('"/quit"'), answer('🎤 Reply: Not quitting. 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Not quitting. 🎤 End']), WAIT);
    await vi.waitFor(() => expect(f.session.busy).toBe(false), WAIT);
    await f.send('x\x1b[1Ay', [started(), receipt('xy'), answer('🎤 Reply: Fine. 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toHaveLength(2), WAIT);
    const typed = f.terminal.write.mock.calls.map(([data]) => String(data));
    expect(typed.some((data) => data.includes('\x1b[1A'))).toBe(false);
    expect(typed.filter((data) => data !== '\r').map((data) => data.replace(/\x1b\[20[01]~/g, ''))).toEqual(['"/quit"', 'xy']);
  });
});

describe('Off', () => {
  it('closes the CLI\'s tree, waits for it, drops the open turn\'s answer and removes the session folder', async () => {
    const f = await fixture();
    await f.start();
    const launch = f.terminal.start.mock.calls[0]![0] as { cwd: string };
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End')]);
    let closed = false;
    f.terminal.close.mockImplementation(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); closed = true; f.terminal.exited = true; });
    await f.session.stopAndWait();
    expect(closed).toBe(true);
    f.record(complete());
    expect(f.replies).toEqual([]);
    expect(f.errors).toEqual([]);
    expect(f.session.busy).toBe(false);
    expect(await readdir(join(f.root, '.nakama-codex-session')).catch(() => [])).not.toContain(launch.cwd.split(/[\\/]/).pop());
  });

  it('a tree that will not close is an error, never passed over', async () => {
    const f = await fixture();
    await f.start();
    f.terminal.close.mockRejectedValue(Error('Old conversation process tree did not exit.'));
    await expect(f.session.stopAndWait()).rejects.toThrow(/did not exit/);
  });

  it('a CLI that exits by itself fails the session in plain words', async () => {
    const f = await fixture();
    await f.start();
    f.terminal.exited = true;
    await vi.waitFor(() => expect(f.errors).toEqual(['The Codex conversation CLI exited.']), { timeout: 2_000 });
    await expect(f.session.submit('Hello')).rejects.toThrow(/not running/);
  });
});

describe('the view: Open CLI shows this session\'s own terminal, and only looks', () => {
  it('RED: gives the one terminal as it is: its size, its screen so far, and every chunk it writes from then on', async () => {
    const f = await fixture();
    await f.start();
    f.output('\x1b[2J› Ask Codex to do anything');
    const view = f.session.view!;
    expect([view.cols, view.rows]).toEqual([120, 24]);
    expect(view.snapshot).toBe('\x1b[2J› Ask Codex to do anything');
    const seen: string[] = [];
    const stop = view.onData((chunk) => seen.push(chunk));
    f.output('\r\n• 🎤 Reply:');
    expect(seen).toEqual(['\r\n• 🎤 Reply:']);
    expect(view.snapshot).toBe('\x1b[2J› Ask Codex to do anything\r\n• 🎤 Reply:'); // read when asked, never a copy gone stale
    stop();
    f.output(' more');
    expect(seen).toHaveLength(1);
    expect(f.watchers.size).toBe(0);
    // One terminal, viewed: nothing was started for the view.
    expect(f.terminal.start).toHaveBeenCalledTimes(1);
  });

  it('the view carries no way in: nothing to type with, and its one ask, a size, is never input', async () => {
    const f = await fixture();
    await f.start();
    const view = f.session.view! as unknown as Record<string, unknown>;
    // Since dab3a9f (the CLI fills its panel) the view may ask for its panel's grid; nothing else is a way in.
    expect(Object.keys(view).sort()).toEqual(['cols', 'onData', 'resize', 'rows', 'snapshot']);
    for (const name of ['write', 'input', 'submit', 'close', 'stop']) expect(view[name], name).toBeUndefined();
    const stop = (view.onData as (l: (chunk: string) => void) => () => void)(() => undefined);
    stop();
    expect(f.terminal.write).not.toHaveBeenCalled();
    expect(f.terminal.resize).not.toHaveBeenCalled(); // looking alone sizes nothing
    (view.resize as (cols: number, rows: number) => void)(100, 30);
    expect(f.terminal.resize).toHaveBeenCalledWith(100, 30); // applied between turns (sessionResize.test.ts)
    expect(f.terminal.write).not.toHaveBeenCalled();
  });

  it('RED: watching changes nothing: with two viewers on, a line is typed once and answered once', async () => {
    const f = await fixture();
    await f.start();
    const a: string[] = [], b: string[] = [];
    f.session.view!.onData((chunk) => a.push(chunk));
    f.session.view!.onData((chunk) => b.push(chunk));
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    f.output('painted');
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: Hi! 🎤 End']), WAIT);
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toEqual(['\x1b[200~Hello\x1b[201~', '\r']);
    expect(f.terminal.resize).not.toHaveBeenCalled();
    expect([a, b]).toEqual([['painted'], ['painted']]);
  });

  it('a viewer that throws never reaches the session', async () => {
    const f = await fixture();
    await f.start();
    f.session.view!.onData(() => { throw Error('the page broke'); });
    expect(() => f.output('painted')).not.toThrow();
    await f.send('Hello', [started(), receipt('Hello'), answer('🎤 Reply: Hi! 🎤 End'), complete()]);
    await vi.waitFor(() => expect(f.replies).toHaveLength(1), WAIT);
  });

  it('a terminal that cannot be watched gives no view', async () => {
    const f = await fixture({ noOutput: true });
    await f.start();
    expect(f.session.view).toBeUndefined();
  });
});

/**
 * The held thread's size is read from Codex's own record (its `token_count` rows: the input the last
 * request carried), so the pool can roll the session over at a budget; and a turn nobody waits on any more (its reply
 * wait ran out) is ended, so the session takes the next turn. The soak's last turn was abandoned at the 45 s wait and
 * never ended: the session stayed "answering" and six turns were refused not_ready (K's Report, cause 2).
 */
describe('the thread size, and a turn nobody waits on', () => {
  const tokens = (input: number | null): ConversationRecord => ({ type: 'event_msg', payload: { type: 'token_count',
    info: input === null ? null : { total_token_usage: { input_tokens: input * 3, output_tokens: 40 }, last_token_usage: { input_tokens: input, output_tokens: 13 }, model_context_window: 475_000 } } });

  it('RED: the thread size is the input of the last request Codex recorded; a row with no usage changes nothing', async () => {
    const f = await fixture();
    await f.start();
    expect(f.session.contextTokens).toBeUndefined();
    await f.send('Hello', [started(), receipt('Hello'), tokens(6_557), answer('🎤 Reply: Hi! 🎤 End'), tokens(6_602), tokens(null), complete()]);
    await vi.waitFor(() => expect(f.replies).toHaveLength(1), WAIT);
    expect(f.session.contextTokens).toBe(6_602);
  });

  it('RED: an abandoned turn is interrupted, its end is read from the record, and the next turn is answered', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello')]);
    expect(f.session.busy).toBe(true);
    f.terminal.write.mockImplementation((data: string) => { if (data === '\x1b') f.arrive(aborted()); });
    await expect(f.session.abandonTurn()).resolves.toBe(true);
    expect(f.terminal.write.mock.calls.map((call) => call[0])).toContain('\x1b');
    expect(f.session.busy).toBe(false);
    await f.send('Again', [started('turn-2'), receipt('Again', 'turn-2'), answer('🎤 Reply: yes 🎤 End'), complete('turn-2')]);
    await vi.waitFor(() => expect(f.replies).toEqual(['🎤 Reply: yes 🎤 End']), WAIT);
    expect(f.errors).toEqual([]);
  });

  it('RED: an abandoned turn that still completes is ended, and its late answer goes to nobody', async () => {
    const f = await fixture();
    await f.start();
    await f.send('Hello', [started(), receipt('Hello')]);
    f.terminal.write.mockImplementation((data: string) => { if (data === '\x1b') f.arrive(answer('🎤 Reply: too late 🎤 End'), complete()); });
    await expect(f.session.abandonTurn()).resolves.toBe(true);
    expect(f.session.busy).toBe(false);
    expect(f.replies).toEqual([]);
    expect(f.errors).toEqual([]);
  });

  it('RED: a turn the CLI does not end on the interrupt stays open, and the answer is false: the caller recycles', async () => {
    const f = await fixture({ interruptMs: 120 });
    await f.start();
    await f.send('Hello', [started(), receipt('Hello')]);
    f.terminal.write.mockImplementation(() => undefined);
    await expect(f.session.abandonTurn()).resolves.toBe(false);
    expect(f.session.busy).toBe(true);
  });

  it('with no open turn there is nothing to end: true at once, and nothing is typed', async () => {
    const f = await fixture();
    await f.start();
    await expect(f.session.abandonTurn()).resolves.toBe(true);
    expect(f.terminal.write).not.toHaveBeenCalled();
  });
});
