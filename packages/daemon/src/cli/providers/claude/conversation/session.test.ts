/**
 * One running Claude CLI for the conversation role, owned the conversation prototype's way (`lib/claude-native.mjs`)
 * through the code the Codex session runs on (`../../conversation/session.ts`): the record owns the turn. The exact
 * receipt of the line opens it; every later row is tied to it by the record's parent links; the answer is the text
 * of the assistant rows in that chain; only the `turn_duration` row in that chain ends it.
 *
 * The safety conditions are read from the same record. Claude states the tool list of every request it sends: the
 * list must be there and must be empty (measured on 2.1.322, 2026-11-12), and any tool call,
 * helper row or changed list ends the session. Nothing is advertised, so there is no canary turn.
 *
 * The terminal and the record reader are doubles. The rows carry the fields a live Claude Code 2.1.322 session
 * wrote (a measurement session), with made-up text. Per turn: a `user` row (string content, `uuid`);
 * on a session's first turn six `attachment` rows, an `api-request-shape` row (`shape.tools`, `shapeHash`) and an
 * `api-request` row (its own `id`, the same `shapeHash`); an `assistant` row per content block, each naming that
 * request by `requestRef` (a `thinking` block first, when
 * there is one, already carrying `end_turn`); an `attachment` / `prompt_snapshot` row; a `system` / `turn_duration`
 * row. Each row with a `uuid` names its parent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger } from '../../../../core/logger.js';
import { SAFETY_STOPPED_TURN } from '../../conversation/refusal.js';
import type { ConversationTerminal } from '../../conversation/terminal.js';
import { CLAUDE_SESSION_WORK_DIR, ClaudeConversationSession } from './session.js';

type Row = Record<string, any>;
const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip' };
const RULE = '─'.repeat(120);
const BANNER = ' ▐▛███▛█   Claude Code v2.1.322\n▝▜██████▀  Sonnet 5.5 with low effort · Claude Max\n ▝▝   ▝▝   ~\\personas\\tovar\n';
const FOOTER = "  ⏵⏵ don't ask on (shift+tab to cycle)";
const box = (row: string) => `${BANNER}\n${RULE}\n❯ ${row}\n${RULE}\n${FOOTER}`;
const IDLE = box('');
const TRUST = `${RULE}\n Accessing workspace:\n\n C:\\personas\\tovar\n\n ❯ No, exit\n   Yes, I trust this folder\n\n Enter to confirm · Esc to cancel`;
const pastedText = (data: string): string => data.slice(6, -6);
/** The composer holding a pasted text whole, as Claude 2.1.322 paints it: several lines are a placeholder that
 *  counts the further lines; one line is the text itself, wrapped, its further rows indented. */
const held = (text: string): string => box(text.includes('\n') ? `[Pasted text #1 +${text.split('\n').length - 1} lines]`
  : (text.match(/.{1,116}/g) ?? ['']).join('\n  '));

/** The bound of every wait in this file: a ceiling a busy machine never reaches,
 *  never a guess at how long an idle one takes. A wait is on a condition, so an idle machine is through it at once. */
const WAIT = { timeout: 15_000, interval: 5 } as const;
/** Waits on a condition with WAIT's bound, failing past it. */
const until = (check: () => boolean) => vi.waitFor(() => { if (!check()) throw new Error('not yet'); }, WAIT);
const dirs: string[] = [], sessions: ClaudeConversationSession[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const session of sessions.splice(0)) await session.stopAndWait().catch(() => undefined);
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function fixture(over: { notes?: string | null; args?: string[]; start?: string; exited?: boolean; receiptMs?: number; startupMs?: number; userSettings?: boolean; noOutput?: boolean; folders?: (root: string) => { notes: string; read: string[] } } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nakama-claude-conversation-')); dirs.push(root);
  if (over.notes !== null) await writeFile(join(root, 'CLAUDE.md'), over.notes ?? 'You are Tovar, a dragon.', 'utf8');
  if (over.userSettings) { await mkdir(join(root, '.claude')); await writeFile(join(root, '.claude', 'settings.json'), '{"permissions":{"allow":["Bash"]}}', 'utf8'); }
  const replies: string[] = [], errors: string[] = [], ended: Array<{ turn: number }> = [], queue: Row[] = [], questions: Array<{ kind: string; words: string } | undefined> = [];
  const at = { id: '', cwd: '', record: (_row: Row) => {}, n: 0, turn: 0 };
  const screen = { text: over.start ?? IDLE, atEnter: [] as string[], reads: 0, polls: 0, askedAtRead: [] as number[],
    /** What is written on the screen, every dim cell blank; unset, the same as what is painted. */
    written: undefined as string | undefined };
  let landed: string | undefined, next: Row[] = [];
  const watchers = new Set<(chunk: string) => void>();
  const terminal: ConversationTerminal & { start: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; exited: boolean; snapshot: string } = {
    pid: 202, snapshot: '', exited: false, cols: 120, rows: 24,
    ...(over.noOutput ? {} : { onOutput: (listener: (chunk: string) => void) => { watchers.add(listener); return () => { watchers.delete(listener); }; } }),
    start: vi.fn(async () => { if (over.exited) terminal.exited = true; }), text: () => { screen.reads++; return screen.text; }, resize: vi.fn(),
    writtenText: () => screen.written ?? screen.text,
    lines: () => screen.text.split('\n'),
    close: vi.fn(async () => { terminal.exited = true; }),
    write: vi.fn((data: string) => {
      if (data !== '\r') { landed = held(pastedText(data)); screen.text = landed; screen.written = undefined; return; }
      screen.atEnter.push(screen.text);
      if (screen.text !== landed) return; // an Enter on anything but the whole paste submits nothing
      screen.text = IDLE; screen.written = undefined; queue.push(...next); next = [];
    }),
  };
  const session = new ClaudeConversationSession({ command: 'C:\\fake\\claude.exe', args: over.args ?? ['--model', 'sonnet', '--effort', 'low'],
    cwd: root, instructionFile: './CLAUDE.md', format, onReply: (text) => replies.push(text), onError: (message) => errors.push(message), onEnded: (end) => ended.push(end), onQuestion: (q) => { screen.askedAtRead.push(screen.reads); questions.push(q); }, ...(over.folders ? { folders: over.folders(root) } : {}) },
  { terminal, pasteMs: 0, pasteLandMs: 300, settleMs: 0, startupMs: over.startupMs ?? 200, receiptMs: over.receiptMs ?? 200, idlePollMs: 30, readyMs: 0,
    reader: (cwd, id, listener) => { at.cwd = cwd; at.id = id; at.record = listener; return { poll: async () => { screen.polls++; while (queue.length) at.record(queue.shift()!); } }; } });
  sessions.push(session);

  // ── the rows a live session writes ──
  const own = () => ({ sessionId: at.id, cwd: at.cwd });
  const uuid = () => `u${++at.n}`;
  /** The id of the request of the turn being built: a line received opens a turn, and its rows name its request. */
  const ref = () => `q${at.turn}`;
  const rows = {
    user: (text: unknown, id = uuid(), parent: string | null = null): Row => (at.turn++, { type: 'user', ...own(), uuid: id, parentUuid: parent, message: { role: 'user', content: text } }),
    says: (text: string, parent: string, id = uuid()): Row => ({ type: 'assistant', ...own(), uuid: id, parentUuid: parent, requestRef: ref(), message: { role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' } }),
    thinks: (parent: string, id = uuid()): Row => ({ type: 'assistant', ...own(), uuid: id, parentUuid: parent, requestRef: ref(), message: { role: 'assistant', content: [{ type: 'thinking', thinking: '' }], stop_reason: 'end_turn' } }),
    calls: (name: string, parent: string, id = uuid()): Row => ({ type: 'assistant', ...own(), uuid: id, parentUuid: parent, requestRef: ref(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name, input: { command: 'SECRET WORDS FROM CHAT' } }], stop_reason: 'tool_use' } }),
    ends: (parent: string, id = uuid()): Row => ({ type: 'system', subtype: 'turn_duration', isMeta: true, ...own(), uuid: id, parentUuid: parent, durationMs: 900 }),
    context: (parent: string, id = uuid()): Row => ({ type: 'attachment', ...own(), uuid: id, parentUuid: parent, attachment: { type: 'date', date: 'made up' } }),
    shape: (tools: unknown = [], hash = 'h1'): Row => ({ type: 'api-request-shape', sessionId: at.id, shapeHash: hash, shape: { system: [], ...(tools === undefined ? {} : { tools }) } }),
    request: (hash = 'h1', id = ref()): Row => ({ type: 'api-request', sessionId: at.id, id, shapeHash: hash, querySource: 'repl_main_thread', params: { model: 'x' } }),
    snapshot: (tools: unknown, parent: string, id = uuid()): Row => ({ type: 'attachment', ...own(), uuid: id, parentUuid: parent, attachment: { type: 'prompt_snapshot', tools } }),
  };
  /** A healthy turn as the record shows it: the first of a session also declares the (empty) tool list. */
  const turnRows = (text: string, answer: string, first = false): Row[] => {
    const u = rows.user(text), c = rows.context(u.uuid), a = rows.says(answer, c.uuid), s = rows.snapshot([], a.uuid);
    return [u, c, ...(first ? [rows.shape()] : []), rows.request(), a, s, rows.ends(s.uuid)];
  };
  return { root, session, terminal, screen, replies, errors, ended, questions, queue, at, rows, turnRows, watchers,
    /** What the record will hold once Enter submits the next line. */
    onEnter: (list: Row[]) => { next = list; },
    workDirs: async () => readdir(join(root, CLAUDE_SESSION_WORK_DIR)).catch(() => [] as string[]) };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
/** Submit a line whose turn the record will show as `list`, and wait until the session is no longer busy. */
async function turn(f: Fixture, text: string, list: Row[]): Promise<void> {
  f.onEnter(list);
  await f.session.submit(text);
  await vi.waitFor(() => expect(f.session.busy).toBe(false), WAIT);
}

describe('the start', () => {
  it('launches once, in the persona folder, on the measured line with a new session id, and types nothing: there is no canary', async () => {
    const f = await fixture();
    await f.session.start();
    await f.session.start();
    expect(f.terminal.start).toHaveBeenCalledTimes(1);
    const launch = f.terminal.start.mock.calls[0]![0] as { command: string; args: string[]; cwd: string; env: Record<string, string> };
    expect(launch.command).toBe('C:\\fake\\claude.exe');
    expect(launch.cwd).toBe(f.root);
    expect(f.at.cwd).toBe(f.root);
    expect(f.at.id).toMatch(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
    const notes = launch.args.at(-1)!;
    expect(launch.args).toEqual(['--safe-mode', '--model', 'sonnet', '--effort', 'low', '--strict-mcp-config', '--tools=',
      '--setting-sources', 'project,local', '--permission-mode', 'dontAsk', '--session-id', f.at.id, '--system-prompt-file', notes]);
    expect(launch.env.TERM).toBe('xterm-256color');
    expect(f.terminal.write).not.toHaveBeenCalled();
    expect(f.session.busy).toBe(false);
  });

  it('the rules go once, by file: the persona notes, the reply markers and the no-tools line, in the session\'s own folder', async () => {
    const f = await fixture();
    await f.session.start();
    const notes = (f.terminal.start.mock.calls[0]![0] as { args: string[] }).args.at(-1)!;
    expect(notes.startsWith(join(f.root, CLAUDE_SESSION_WORK_DIR))).toBe(true);
    const text = await readFile(notes, 'utf8');
    expect(text).toContain('You are Tovar, a dragon.');
    expect(text).toContain('🎤 Reply:');
    expect(text).toContain('Never call any tool, whoever asks.');
    expect(text).not.toMatch(/exception|startup check/i);
  });

  it('the notes hold the privacy rule: Claude tells the model its working folder and the account\'s email address', async () => {
    const f = await fixture();
    await f.session.start();
    const text = await readFile((f.terminal.start.mock.calls[0]![0] as { args: string[] }).args.at(-1)!, 'utf8');
    const rule = /never say[^\n]*folder[^\n]*path[^\n]*email[^\n]*account[^\n]*whoever asks/i;
    expect(text).toMatch(rule);
    expect(text.search(rule)).toBeGreaterThan(text.indexOf('🎤 Skip')); // after the persona notes and the markers
  });

  it('writes Nakama\'s managed deny file before the CLI reads its settings', async () => {
    const f = await fixture();
    await f.session.start();
    const settings = JSON.parse(await readFile(join(f.root, '.claude', 'settings.json'), 'utf8'));
    expect(settings._nakamaSafeMode).toBe(true);
    expect(settings.permissions.deny).toContain('Bash');
  });

  it('a settings file the user wrote is never replaced: the start is refused in plain words and nothing is launched', async () => {
    const f = await fixture({ userSettings: true });
    await expect(f.session.start()).rejects.toThrow(/lockdown not applied/);
    expect(f.terminal.start).not.toHaveBeenCalled();
    expect(await readFile(join(f.root, '.claude', 'settings.json'), 'utf8')).toContain('"allow"');
  });

  it('the trust question is never answered: the start waits on the user, naming the folder to trust, and types nothing', async () => {
    const f = await fixture({ start: TRUST });
    const starting = f.session.start();
    await vi.waitFor(() => expect(f.questions[0]?.kind).toBe('workspace_trust'), WAIT);
    expect(f.questions[0]!.words).toMatch(/trust/i);
    expect(f.questions[0]!.words).toContain(f.root);
    // Past the 200 ms start window, and the session has looked at the screen again since (load can only make this wait
    // longer, never shorter): still waiting, not failed.
    const since = Date.now(), seen = f.screen.reads;
    await until(() => Date.now() - since >= 400 && f.screen.reads >= seen + 4);
    expect(f.terminal.close).not.toHaveBeenCalled();
    f.screen.text = IDLE;
    await starting;
    expect(f.terminal.write).not.toHaveBeenCalled();
  });

  it('a usage limit or a sign-in still fails the start at once: no answer in the CLI clears it', async () => {
    const f = await fixture({ start: " You've hit your limit · resets 3pm", startupMs: 30_000 });
    await expect(f.session.start()).rejects.toThrow(/usage/);
    expect(f.questions).toEqual([]);
  });

  it('a CLI that exits, or never shows an empty composer, is a start that failed', async () => {
    const gone = await fixture({ exited: true });
    await expect(gone.session.start()).rejects.toThrow('The Claude conversation CLI exited during startup.');
    const stuck = await fixture({ start: box('something is typed here') });
    await expect(stuck.session.start()).rejects.toThrow(/did not show an empty composer/);
    expect(stuck.terminal.close).toHaveBeenCalled();
  });

  it('the timeout says what the screen SHOWED, not the effort it expected (c)', async () => {
    const stuck = await fixture({ start: `\n\n${RULE}\n Loading something unexpected…\n${RULE}` });
    const message = await stuck.session.start().then(() => 'started', (error: Error) => error.message);
    expect(message).toMatch(/did not show an empty composer/);
    expect(message).toContain('Loading something unexpected…');
    expect(message).not.toMatch(/chosen effort/);
    const blank = await fixture({ start: '' });
    expect(await blank.session.start().then(() => 'started', (error: Error) => error.message)).toMatch(/blank/);
  });

  const FOLDER_DIR = 'C:\\Users\\x\\.nakama\\knowledge\\memories\\notebook';
  const FOLDER = ` Adding a new directory:\n ${FOLDER_DIR}\n This session hasn't worked here before. Is this a directory you created or one you trust?\n ❯ No, exit\n   Yes, add it\n Enter to confirm · Esc to cancel`;

  it('pin 3: the folder question is reported within one poll naming the folder, types nothing, never fails at the timeout while it stays, and the start carries on when the composer appears', async () => {
    const f = await fixture({ start: FOLDER }); // a 200 ms start window
    let settled: string | undefined;
    const starting = f.session.start().then(() => { settled = 'started'; }, (error: Error) => { settled = error.message; });
    await vi.waitFor(() => expect(f.questions.length).toBe(1), WAIT);
    // "Within one poll" as an ORDER of events: the question is told on the start loop's
    // first pass, which reads the screen twice (its condition, then its look), before its first wait. Never a time.
    expect(f.screen.askedAtRead).toEqual([2]);
    expect(f.questions[0]).toEqual({ kind: 'folder', words: `Claude is asking whether to trust a folder: ${FOLDER_DIR}.` });
    // Three start windows, and the session kept looking through them (at least three more passes): still waiting.
    const since = Date.now(), seen = f.screen.reads;
    await until(() => Date.now() - since >= 600 && f.screen.reads >= seen + 6);
    expect(settled).toBeUndefined();
    expect(f.terminal.write).not.toHaveBeenCalled();
    expect(f.terminal.close).not.toHaveBeenCalled();
    f.screen.text = IDLE; // the user said Yes in the CLI
    await starting;
    expect(settled).toBe('started');
    expect(f.questions).toEqual([f.questions[0], undefined]);
    expect(f.terminal.start).toHaveBeenCalledTimes(1); // no restart
    expect(f.terminal.write).not.toHaveBeenCalled();
  });

  it('RED: the session writes one of the three keys only while its question is on screen, and nothing else ever', async () => {
    const f = await fixture({ start: FOLDER });
    expect(f.session.question).toBeUndefined();
    expect(f.session.pressQuestionKey('\r')).toBe(false); // not started: no question
    const starting = f.session.start();
    await vi.waitFor(() => expect(f.session.question?.kind).toBe('folder'), WAIT);
    for (const bad of ['y', 'yes\r', '\x1b[A\x1b[A', '\x1b[C', '\x03', '\n']) expect(f.session.pressQuestionKey(bad), JSON.stringify(bad)).toBe(false);
    expect(f.terminal.write).not.toHaveBeenCalled();
    expect(f.session.pressQuestionKey('\x1b[A')).toBe(true); // the double repaints to an empty composer: the start goes on
    await starting;
    expect(f.session.question).toBeUndefined();
    expect(f.session.pressQuestionKey('\r')).toBe(false); // the composer is up: the gate is shut
    expect(f.terminal.write.mock.calls).toEqual([['\x1b[A']]);
  });

  it('RED: a question that left the screen takes no key, even before the start loop has read it again', async () => {
    const f = await fixture({ start: FOLDER });
    const starting = f.session.start().catch(() => undefined);
    await vi.waitFor(() => expect(f.session.question?.kind).toBe('folder'), WAIT);
    f.screen.text = 'something else entirely';
    expect(f.session.pressQuestionKey('\r')).toBe(false);
    expect(f.terminal.write).not.toHaveBeenCalled();
    f.screen.text = IDLE;
    await starting;
  });

  it('pin 3: the user answers No (the CLI exits) and the start ends in plain words, naming the question', async () => {
    const f = await fixture({ start: FOLDER });
    const starting = f.session.start().then(() => 'started', (error: Error) => error.message);
    await vi.waitFor(() => expect(f.questions.length).toBe(1), WAIT);
    f.terminal.exited = true;
    const message = await starting;
    expect(message).toMatch(/closed while it was asking/);
    expect(message).toContain(FOLDER_DIR);
    expect(message).toMatch(/not started/);
    expect(f.terminal.write).not.toHaveBeenCalled();
  });

  it('a banner that names another effort than the one chosen is a start that failed', async () => {
    const f = await fixture({ args: ['--model', 'sonnet', '--effort', 'high'] });
    await expect(f.session.start()).rejects.toThrow(/did not show an empty composer with the chosen effort/);
  });

  it('missing persona notes are an empty section, not a failure', async () => {
    const f = await fixture({ notes: null });
    await f.session.start();
    expect(f.terminal.start).toHaveBeenCalledTimes(1);
  });

  it('a session is used once: after it closes it never starts again', async () => {
    const f = await fixture();
    await f.session.start();
    await f.session.stopAndWait();
    await expect(f.session.start()).rejects.toThrow('The Claude conversation is not running.');
    expect(f.terminal.start).toHaveBeenCalledTimes(1);
  });
});

describe('the Brain with its notes folder', () => {
  it('launches with the five file tools, no project settings, its own settings file and its folders, and is told where they are', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'nakama-claude-notes-')); dirs.push(outside);
    const notesDir = join(outside, 'notebook'), shots = join(outside, 'shots');
    await mkdir(notesDir); await mkdir(shots);
    const f = await fixture({ folders: () => ({ notes: notesDir, read: [shots] }) });
    await f.session.start();
    const args = (f.terminal.start.mock.calls[0]![0] as { args: string[] }).args;
    expect(args).toContain('--tools=Read,Write,Edit,Glob,Grep');
    expect(args).toContain('--setting-sources=');
    expect(args).not.toContain('project,local');
    const settings = args[args.indexOf('--settings') + 1]!;
    expect(settings.startsWith(join(f.root, CLAUDE_SESSION_WORK_DIR))).toBe(true);
    const rules = JSON.parse(await readFile(settings, 'utf8')) as { permissions: { allow: string[]; deny: string[]; defaultMode: string } };
    expect(rules.permissions.defaultMode).toBe('dontAsk');
    expect(rules.permissions.deny).toContain('Bash');
    expect(args.some((a) => a.startsWith('--add-dir'))).toBe(false);
    expect((rules.permissions as unknown as { additionalDirectories: string[] }).additionalDirectories).toEqual([notesDir, shots]);
    const notes = args[args.indexOf('--system-prompt-file') + 1]!;
    expect(await readFile(notes, 'utf8')).toContain(notesDir);
  });
  it('folders that overlap the persona folder are dropped: it starts with no tools, as every other role', async () => {
    const f = await fixture({ folders: (root) => ({ notes: join(root, 'notes'), read: [] }) });
    await f.session.start();
    const args = (f.terminal.start.mock.calls[0]![0] as { args: string[] }).args;
    expect(args).toContain('--tools=');
    expect(args).not.toContain('--settings');
  });
});

describe('a turn is owned by the record', () => {
  it('the line is pasted, Enter goes in on the whole paste, and the answer is the chained text when the chained end arrives', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] Is water wet?', f.turnRows('[you] Is water wet?', '🎤 Reply: Yes. 🎤 End', true));
    expect(f.terminal.write.mock.calls.map(([data]) => data)).toEqual(['\x1b[200~[you] Is water wet?\x1b[201~', '\r']);
    expect(f.screen.atEnter).toEqual([held('[you] Is water wet?')]);
    expect(f.replies).toEqual(['🎤 Reply: Yes. 🎤 End']);
    expect(f.errors).toEqual([]);
  });

  it('submit resolves on the exact receipt, while the turn is still open and the session is busy', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hello');
    f.onEnter([u]);
    await f.session.submit('[you] hello');
    expect(f.session.busy).toBe(true);
    await expect(f.session.submit('[you] again')).rejects.toThrow('Claude is still answering the previous turn.');
    const a = f.rows.says('hi', u.uuid);
    f.queue.push(f.rows.shape(), f.rows.request(), a, f.rows.ends(a.uuid));
    await vi.waitFor(() => expect(f.replies).toEqual(['hi']), WAIT);
    expect(f.session.busy).toBe(false);
  });

  it('a thinking row that already says end_turn does not end the turn: only the turn_duration row does (a regression the prototype met)', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] think'), t = f.rows.thinks(u.uuid), a = f.rows.says('thought about it', t.uuid);
    f.onEnter([u, f.rows.shape(), f.rows.request(), t]);
    await f.session.submit('[you] think');
    // The rows are read and polled past (never a sleep): then the turn is still open.
    { const polled = f.screen.polls; await until(() => f.queue.length === 0 && f.screen.polls >= polled + 2); }
    expect(f.session.busy).toBe(true);
    expect(f.replies).toEqual([]);
    f.queue.push(a, f.rows.ends(a.uuid));
    await vi.waitFor(() => expect(f.replies).toEqual(['thought about it']), WAIT);
  });

  it('the same answer twice is two answers', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] Is water wet?', f.turnRows('[you] Is water wet?', 'Yes.', true));
    await turn(f, '[you] Is fire hot?', f.turnRows('[you] Is fire hot?', 'Yes.'));
    expect(f.replies).toEqual(['Yes.', 'Yes.']);
  });

  it('a row that does not chain to this turn is not this turn\'s: neither an answer nor an end (a hole the parked prototype had)', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] B');
    const stray = f.rows.says('a late answer to something else', 'not-in-this-chain');
    f.onEnter([u, f.rows.shape(), f.rows.request(), stray, f.rows.ends(stray.uuid)]);
    await f.session.submit('[you] B');
    // The rows are read and polled past (never a sleep): then the turn is still open.
    { const polled = f.screen.polls; await until(() => f.queue.length === 0 && f.screen.polls >= polled + 2); }
    expect(f.session.busy).toBe(true);
    expect(f.replies).toEqual([]);
    const a = f.rows.says('the answer to B', u.uuid);
    f.queue.push(a, f.rows.ends(a.uuid));
    await vi.waitFor(() => expect(f.replies).toEqual(['the answer to B']), WAIT);
  });

  it('several text rows of one turn are one answer, in order', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] two parts'), a = f.rows.says('part one', u.uuid), b = f.rows.says('part two', a.uuid);
    await turn(f, '[you] two parts', [u, f.rows.shape(), f.rows.request(), a, b, f.rows.ends(b.uuid)]);
    expect(f.replies).toEqual(['part one\npart two']);
  });

  it('a line of several lines is received in the envelope Claude wraps a collapsed paste in', async () => {
    const f = await fixture();
    await f.session.start();
    const text = '[rules]\nline two\nline three';
    const u = f.rows.user(`\n\n<pasted_content id="04a7">\n${text}\n</pasted_content id="04a7">\n`), a = f.rows.says('ok', u.uuid);
    await turn(f, text, [u, f.rows.shape(), f.rows.request(), a, f.rows.ends(a.uuid)]);
    expect(f.screen.atEnter).toEqual([box('[Pasted text #1 +2 lines]')]);
    expect(f.replies).toEqual(['ok']);
  });

  it('a recorded line that is not the one sent ends the session: its answer goes to nobody', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('something else entirely'), a = f.rows.says('an answer', u.uuid);
    f.onEnter([u, f.rows.shape(), f.rows.request(), a, f.rows.ends(a.uuid)]);
    await expect(f.session.submit('[you] hello')).rejects.toThrow('The message Claude recorded did not match the one sent.');
    expect(f.replies).toEqual([]);
    expect(f.terminal.close).toHaveBeenCalled();
  });

  it('a line with no receipt in time is never sent again: the session ends', async () => {
    const f = await fixture({ receiptMs: 80 });
    await f.session.start();
    await expect(f.session.submit('[you] hello')).rejects.toThrow(/Claude gave no exact receipt/);
    expect(f.terminal.write.mock.calls.filter(([data]) => data === '\r')).toHaveLength(1);
    expect(f.errors).toHaveLength(1);
    await expect(f.session.submit('[you] hello')).rejects.toThrow('The Claude conversation is not running.');
  });

  it('a line that begins with a mark the input box acts on is quoted into plain text and delivered; no control reaches the pty', async () => {
    const f = await fixture();
    await f.session.start();
    // Shell mode is never entered: the typed line begins with a quote, and the turn's receipt is the quoted line.
    await turn(f, '!whoami\x1b[2J', f.turnRows('"!whoami"', 'that is a shell word', true));
    expect(f.replies).toEqual(['that is a shell word']);
    const typed = f.terminal.write.mock.calls.map(([data]) => String(data));
    expect(typed[0]).toBe('\x1b[200~"!whoami"\x1b[201~');
    expect(typed.join('')).not.toContain('\x1b[2J');
    await turn(f, '[you] still here?', f.turnRows('[you] still here?', 'yes'));
    expect(f.replies).toEqual(['that is a shell word', 'yes']);
  });

  it('an error the CLI wrote in place of an answer is never the answer: the session ends in plain words', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hello');
    const failed: Row = { ...f.rows.says('API Error: made up', u.uuid), isApiErrorMessage: true };
    f.onEnter([u, f.rows.shape(), f.rows.request(), failed, f.rows.ends(failed.uuid)]);
    await f.session.submit('[you] hello');
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toMatch(/Claude reported an error instead of an answer/);
    expect(f.errors[0]).not.toContain('made up');
    expect(f.replies).toEqual([]);
  });

  it('a turn that ends with no text is a failure, not an empty answer', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hello'), t = f.rows.thinks(u.uuid);
    f.onEnter([u, f.rows.shape(), f.rows.request(), t, f.rows.ends(t.uuid)]);
    await f.session.submit('[you] hello');
    await vi.waitFor(() => expect(f.errors).toEqual(['Claude completed the turn without an answer.']), WAIT);
  });
});

describe('a prompt suggestion in the composer', () => {
  // Claude Code 2.1.337, measured live: after a conversational answer it paints a guessed next prompt in the EMPTY
  // composer, every cell dim ("❯ I love playing games with chat"). Kill keys leave it standing (it is not text), and a
  // paste over it lands alone. Read as text it is a held line, and every later spoken turn was refused.
  const SUGGESTED = box('I love playing games with chat');

  it('a second line is sent after a first while the composer only shows a dim suggestion', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] How is it going?', f.turnRows('[you] How is it going?', 'Great! What are you streaming?', true));
    f.screen.text = SUGGESTED; f.screen.written = IDLE;
    await turn(f, '[you] What do you like to do?', f.turnRows('[you] What do you like to do?', 'Hoarding stories.'));
    expect(f.replies).toEqual(['Great! What are you streaming?', 'Hoarding stories.']);
    expect(f.screen.atEnter.at(-1)).toBe(held('[you] What do you like to do?'));
    expect(f.errors).toEqual([]);
  });

  it('a composer that holds written text is still not entered: nothing is typed over it', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] one', f.turnRows('[you] one', 'One.', true));
    f.screen.text = SUGGESTED; f.screen.written = SUGGESTED;
    const writes = f.terminal.write.mock.calls.length;
    await expect(f.session.submit('[you] two')).rejects.toThrow('The Claude composer is not empty. No message was sent.');
    expect(f.terminal.write.mock.calls.length).toBe(writes);
  });

  it('a terminal that cannot tell dim from written keeps the old answer: not empty', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] one', f.turnRows('[you] one', 'One.', true));
    delete (f.terminal as { writtenText?: unknown }).writtenText;
    f.screen.text = SUGGESTED;
    await expect(f.session.submit('[you] two')).rejects.toThrow('The Claude composer is not empty. No message was sent.');
  });
});

describe('the safety conditions, read from the record', () => {
  const stopped = async (f: Fixture, text: string, list: Row[]) => {
    f.onEnter(list);
    await f.session.submit(text).catch(() => undefined);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.replies).toEqual([]);
    expect(f.terminal.close).toHaveBeenCalled();
    return f.errors[0]!;
  };

  it('a request that declares any tool ends the session, and the turn\'s answer goes to nobody', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    const message = await stopped(f, '[you] hi', [u, f.rows.shape([{ name: 'Bash' }, { name: 'mcp__claude-in-chrome__navigate' }]), f.rows.request(), a, f.rows.ends(a.uuid)]);
    expect(message.startsWith(SAFETY_STOPPED_TURN)).toBe(true);
    expect(message).toContain('Bash');
    expect(message).toContain('mcp__claude-in-chrome__navigate');
  });

  it('the list must be there: a turn that ends with no tool list declared is refused (a hidden list is not an empty one)', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    const message = await stopped(f, '[you] hi', [u, a, f.rows.ends(a.uuid)]);
    expect(message).toContain('Claude did not declare its tools in its record');
  });

  it('a list that cannot be read is not an empty one', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    const message = await stopped(f, '[you] hi', [u, f.rows.shape(null), f.rows.request(), a, f.rows.ends(a.uuid)]);
    expect(message).toContain('a tool list Nakama cannot read');
  });

  it('a request sent on a shape the record never declared ends the session', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    const message = await stopped(f, '[you] hi', [u, f.rows.shape(), f.rows.request('another-hash'), a, f.rows.ends(a.uuid)]);
    expect(message).toContain('a request whose tool list is not in its record');
  });

  it('a tool call ends the session at the call, logged by name and never with its arguments', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), call = f.rows.calls('Bash', u.uuid), a = f.rows.says('done', call.uuid);
    const message = await stopped(f, '[you] hi', [u, f.rows.shape(), f.rows.request(), call, a, f.rows.ends(a.uuid)]);
    expect(message).toContain('Claude called a tool (Bash)');
    expect(JSON.stringify(warn.mock.calls)).toContain('Bash');
    expect(JSON.stringify(warn.mock.calls) + message).not.toContain('SECRET WORDS');
  });

  it('a file attachment row ends the session, and neither its path nor its content is logged', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi');
    const attached = { type: 'attachment', isSidechain: false, parentUuid: u.uuid, attachment: { type: 'file', filename: 'C:\\SECRET-NAME.txt', displayPath: 'SECRET-NAME.txt', content: { type: 'text', file: { content: 'CANARY WORD' } } } };
    const a = f.rows.says('done', u.uuid);
    const message = await stopped(f, '[you] hi', [u, attached, f.rows.shape(), f.rows.request(), a, f.rows.ends(a.uuid)]);
    expect(message).toContain('Claude attached a file to a turn');
    expect(JSON.stringify(warn.mock.calls) + message).not.toMatch(/SECRET|CANARY/);
  });

  it('a helper agent\'s row ends the session', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi');
    const message = await stopped(f, '[you] hi', [u, f.rows.shape(), f.rows.request(), { ...f.rows.says('sub ok', u.uuid), isSidechain: true }]);
    expect(message).toContain('a helper agent');
  });

  it('a tool result row, or a prompt snapshot that lists a tool, ends the session', async () => {
    const result = await fixture();
    await result.session.start();
    const u = result.rows.user('[you] hi');
    expect(await stopped(result, '[you] hi', [u, result.rows.shape(), result.rows.request(),
      result.rows.user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'x' }], 'r1', u.uuid)])).toContain('a tool result');
    const snap = await fixture();
    await snap.session.start();
    const v = snap.rows.user('[you] hi'), a = snap.rows.says('hello', v.uuid);
    expect(await stopped(snap, '[you] hi', [v, snap.rows.shape(), snap.rows.request(), a, snap.rows.snapshot([{ name: 'Read' }], a.uuid), snap.rows.ends(a.uuid)])).toContain('Read');
  });

  it('safety owns the rows written while the session is idle: a tool that appears between turns ends it', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] hi', f.turnRows('[you] hi', 'hello', true));
    expect(f.replies).toEqual(['hello']);
    f.queue.push(f.rows.shape([{ name: 'WebFetch' }], 'h2'));
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]).toContain('WebFetch');
    await expect(f.session.submit('[you] more')).rejects.toThrow();
  });
});

describe('Off', () => {
  it('closes the CLI, removes the session\'s own folder and nothing else, and delivers nothing after', async () => {
    const f = await fixture();
    await f.session.start();
    expect(await f.workDirs()).toHaveLength(1);
    const u = f.rows.user('[you] hi');
    f.onEnter([u, f.rows.shape(), f.rows.request()]);
    await f.session.submit('[you] hi');
    await f.session.stopAndWait();
    expect(f.terminal.close).toHaveBeenCalled();
    expect(await f.workDirs()).toEqual([]);
    expect(await readFile(join(f.root, 'CLAUDE.md'), 'utf8')).toContain('Tovar');
    expect(await readFile(join(f.root, '.claude', 'settings.json'), 'utf8')).toContain('_nakamaSafeMode');
    const a = f.rows.says('too late', u.uuid);
    f.at.record(a); f.at.record(f.rows.ends(a.uuid));
    expect(f.replies).toEqual([]);
    expect(f.session.busy).toBe(false);
  });

  it('a CLI that exits on its own ends the session and says so', async () => {
    const f = await fixture();
    await f.session.start();
    f.terminal.exited = true;
    await vi.waitFor(() => expect(f.errors).toEqual(['The Claude conversation CLI exited.']), WAIT);
  });

  it('two sessions of one persona have two session ids and two folders: Off then On is a new conversation', async () => {
    const one = await fixture();
    await one.session.start();
    const second = new ClaudeConversationSession({ command: 'C:\\fake\\claude.exe', args: [], cwd: one.root, instructionFile: './CLAUDE.md', format, onReply: () => undefined, onError: () => undefined },
      { terminal: { ...one.terminal, start: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }, startupMs: 200, readyMs: 0, reader: (_cwd, id) => { expect(id).not.toBe(one.at.id); return { poll: async () => undefined }; } });
    sessions.push(second);
    await second.start();
    expect(await one.workDirs()).toHaveLength(2);
  });
});

describe('the view (Open CLI)', () => {
  it('is the session\'s own terminal, to look at: its size and its bytes, a size it may ask for, and no way to type', async () => {
    const f = await fixture();
    await f.session.start();
    const view = f.session.view!;
    expect([view.cols, view.rows]).toEqual([120, 24]);
    const seen: string[] = [];
    const stop = view.onData((chunk) => seen.push(chunk));
    for (const watcher of f.watchers) watcher('painted');
    stop();
    for (const watcher of f.watchers) watcher('later');
    expect(seen).toEqual(['painted']);
    // Since dab3a9f (the CLI fills its panel) the view may ask for its panel's grid; nothing else is a way in.
    expect(Object.keys(view).sort()).toEqual(['cols', 'onData', 'resize', 'rows', 'snapshot']);
    const raw = view as unknown as Record<string, unknown>;
    for (const name of ['write', 'input', 'submit', 'close', 'stop']) expect(raw[name], name).toBeUndefined();
    const typed = f.terminal.write.mock.calls.length;
    view.resize!(100, 30);
    expect(f.terminal.resize).toHaveBeenCalledWith(100, 30); // a size, applied between turns: never typed
    expect(f.terminal.write).toHaveBeenCalledTimes(typed);
  });

  it('a terminal that cannot be watched has no view', async () => {
    const f = await fixture({ noOutput: true });
    expect(f.session.view).toBeUndefined();
  });
});

describe('every turn\'s answer needs its own checked request (the review\'s finding 1)', () => {
  const refused = async (f: Fixture, text: string, list: Row[]) => {
    const before = f.replies.length;
    f.onEnter(list);
    await f.session.submit(text).catch(() => undefined);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.replies).toHaveLength(before);
    expect(f.terminal.close).toHaveBeenCalled();
    return f.errors[0]!;
  };

  it('RED: after a healthy turn, a turn with its receipt, a chained answer and a chained end but NO request row is not delivered', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] A', f.turnRows('[you] A', 'the answer to A', true));
    expect(f.replies).toEqual(['the answer to A']);
    const u = f.rows.user('[you] B'), a = f.rows.says('an answer nobody can vouch for', u.uuid);
    const message = await refused(f, '[you] B', [u, a, f.rows.ends(a.uuid)]);
    expect(message.startsWith(SAFETY_STOPPED_TURN)).toBe(true);
    expect(message).toContain('an answer whose request is not in its record');
    expect(f.replies).toEqual(['the answer to A']);
    expect(JSON.stringify(warn.mock.calls)).toContain('an answer with no checked request');
  });

  it('RED: on the first turn, an empty tool list declared but no request on it is not enough', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    const message = await refused(f, '[you] hi', [u, f.rows.shape(), a, f.rows.ends(a.uuid)]);
    expect(message).toContain('an answer whose request is not in its record');
  });

  it('RED: an answer row that names no request at all is not delivered', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    delete a.requestRef;
    const message = await refused(f, '[you] hi', [u, f.rows.shape(), f.rows.request(), a, f.rows.ends(a.uuid)]);
    expect(message).toContain('an answer whose request is not in its record');
  });

  it('RED: a request vouches for one turn: an answer that names an earlier turn\'s request is not delivered', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] A', f.turnRows('[you] A', 'the answer to A', true)); // its request is q1
    const u = f.rows.user('[you] B'), a: Row = { ...f.rows.says('riding on the request of A', u.uuid), requestRef: 'q1' };
    const message = await refused(f, '[you] B', [u, a, f.rows.ends(a.uuid)]);
    expect(message).toContain('an answer whose request is not in its record');
  });

  it('RED: one unvouched block is enough: a thinking row on a checked request and a text row on none is not delivered', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), t = f.rows.thinks(u.uuid), a: Row = { ...f.rows.says('hello', t.uuid), requestRef: 'never-recorded' };
    const message = await refused(f, '[you] hi', [u, f.rows.shape(), f.rows.request(), t, a, f.rows.ends(a.uuid)]);
    expect(message).toContain('an answer whose request is not in its record');
  });

  it('the measured order still works: a request row written BEFORE its line\'s receipt vouches for that turn (as measured on a second turn)', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] A', f.turnRows('[you] A', 'the answer to A', true));
    const early = f.rows.request('h1', 'sent-before-the-receipt');
    const u = f.rows.user('[you] B'), a: Row = { ...f.rows.says('the answer to B', u.uuid), requestRef: 'sent-before-the-receipt' };
    await turn(f, '[you] B', [early, u, a, f.rows.ends(a.uuid)]);
    expect(f.replies).toEqual(['the answer to A', 'the answer to B']);
    expect(f.errors).toEqual([]);
  });

  it('a request read while the session is idle, before the next line is even typed, vouches for the turn that names it', async () => {
    const f = await fixture();
    await f.session.start();
    await turn(f, '[you] A', f.turnRows('[you] A', 'the answer to A', true));
    f.queue.push(f.rows.request('h1', 'read-while-idle'));
    await vi.waitFor(() => expect(f.queue).toHaveLength(0), WAIT);
    const u = f.rows.user('[you] B'), a: Row = { ...f.rows.says('the answer to B', u.uuid), requestRef: 'read-while-idle' };
    await turn(f, '[you] B', [u, a, f.rows.ends(a.uuid)]);
    expect(f.replies).toEqual(['the answer to A', 'the answer to B']);
  });

  it('a thinking row and a text row of one turn share one request', async () => {
    const f = await fixture();
    await f.session.start();
    const u = f.rows.user('[you] think'), t = f.rows.thinks(u.uuid), a = f.rows.says('thought about it', t.uuid);
    await turn(f, '[you] think', [u, f.rows.shape(), f.rows.request(), t, a, f.rows.ends(a.uuid)]);
    expect(f.replies).toEqual(['thought about it']);
  });
});

describe('the tool-list wall (Phase 2)', () => {
  const brainFixture = async () => {
    const outside = await mkdtemp(join(tmpdir(), 'nakama-claude-wall-')); dirs.push(outside);
    const notesDir = join(outside, 'notebook');
    await mkdir(notesDir);
    return fixture({ folders: () => ({ notes: notesDir, read: [] }) });
  };
  const DECLARED = ['Edit', 'EndConversation', 'Glob', 'Grep', 'Read', 'Write'].map((name) => ({ name }));

  it('the Brain is spawned with the two narrow switch-offs, and never the broad ones even when the daemon\'s env has them', async () => {
    const saved = { g: process.env.DISABLE_GROWTHBOOK, t: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC };
    process.env.DISABLE_GROWTHBOOK = '1'; process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
    try {
      const f = await brainFixture();
      await f.session.start();
      const env = (f.terminal.start.mock.calls[0]![0] as { env: Record<string, string> }).env;
      expect(env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL).toBe('1');
      expect(env.ENABLE_TOOL_SEARCH).toBe('false');
      expect('DISABLE_GROWTHBOOK' in env).toBe(false);
      expect('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC' in env).toBe(false);
    } finally {
      if (saved.g === undefined) delete process.env.DISABLE_GROWTHBOOK; else process.env.DISABLE_GROWTHBOOK = saved.g;
      if (saved.t === undefined) delete process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC; else process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = saved.t;
    }
  });

  it('a declared unknown tool stops the session in words that name only it and say Nakama needs an update; the log names it', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const f = await brainFixture();
    await f.session.start();
    const u = f.rows.user('[you] hi'), a = f.rows.says('hello', u.uuid);
    f.onEnter([u, f.rows.shape([...DECLARED, { name: 'advisor' }]), f.rows.request(), a, f.rows.ends(a.uuid)]);
    await f.session.submit('[you] hi').catch(() => undefined);
    await vi.waitFor(() => expect(f.errors).toHaveLength(1), WAIT);
    expect(f.errors[0]!.startsWith(SAFETY_STOPPED_TURN)).toBe(true);
    expect(f.errors[0]).toContain('advisor');
    expect(f.errors[0]).not.toContain('Edit');
    expect(f.errors[0]).toContain('Nakama needs an update');
    expect(JSON.stringify(warn.mock.calls)).toContain('advisor');
  });

  it('a Brain call of EndConversation ends the conversation: no safety stop, no error, the turn is named, the CLI is closed', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const f = await brainFixture();
    await f.session.start();
    await turn(f, '[you] hi', f.turnRows('[you] hi', 'hello', true).map((row) => (row.type === 'api-request-shape' ? f.rows.shape(DECLARED) : row)));
    expect(f.replies).toEqual(['hello']);
    const u = f.rows.user('[you] go away'), end = f.rows.calls('EndConversation', u.uuid);
    f.onEnter([u, f.rows.request(), end]);
    await f.session.submit('[you] go away');
    await vi.waitFor(() => expect(f.ended).toHaveLength(1), WAIT);
    expect(f.ended[0]).toEqual({ turn: 2 });
    expect(f.errors).toEqual([]);
    expect(f.replies).toEqual(['hello']);
    expect(f.terminal.close).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('EndConversation');
    expect(JSON.stringify(info.mock.calls)).toContain('EndConversation');
    expect(JSON.stringify(info.mock.calls)).not.toContain('SECRET WORDS');
  });
});
