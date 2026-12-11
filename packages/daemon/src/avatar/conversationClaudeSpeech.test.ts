/**
 * A Claude persona's spoken answers in conversation mode, proven at the speech path, and
 * Open CLI on the same session, proven through the route's own functions with recording sockets: the
 * session's terminal bytes go out to a viewer, and nothing a viewer sends (typed input, a resize) reaches it.
 *
 * The real ConversationService, the real CliPool, the real PersonaModule and the real ClaudeConversationSession.
 * Only what would touch the machine is a double: the supervised terminal and the reader of Claude's record.
 *
 * What it pins:
 *  - the same answer twice ("Yes." and "Yes.") reaches the say path twice;
 *  - what the screen shows never reaches it: an old answer painted again after a new prompt went in is not spoken,
 *    not by the terminal's bytes (which Open CLI watches) and not by the screen the session reads its composer from;
 *  - a Claude session hands no phrase over while it writes, so each answer is spoken once, whole, from the record.
 *    Claude Code 2.1.322 writes an answer to its screen only once it is whole, 39 to 51 ms after its record holds
 *    it (measured on five answers, 2026-11-12), so there is nothing on the screen to speak from early.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RULE = '─'.repeat(120);
const BANNER = ' ▐▛███▛█   Claude Code v2.1.322\n▝▜██████▀  Sonnet 5.5 with low effort · Claude Max\n';
const FOOTER = "  ⏵⏵ don't ask on (shift+tab to cycle)";

const world = vi.hoisted(() => ({
  /** What stands above the composer: the conversation so far, as Claude paints it. */
  history: '',
  /** The composer's row. */
  composer: '',
  /** Each line Nakama submitted (Enter pressed on the whole paste), in order. */
  sent: [] as string[],
  /** The rows the "CLI" wrote; the reader's poll hands them to the session. */
  rows: [] as Array<Record<string, any>>,
  session: { id: '', cwd: '' },
  /** Whoever watches the terminal's raw bytes (the module, for Open CLI). */
  watchers: new Set<(chunk: string) => void>(),
  closed: 0,
  /** Everything written to the session's terminal, and how often it was resized. */
  typed: [] as string[],
  resizes: 0,
}));

vi.mock('../cli/providers/conversation/terminal.js', () => ({
  CONVERSATION_TERMINAL: { cols: 120, rows: 24 },
  NativeConversationTerminal: class {
    pid = 5151; snapshot = ''; exited = true; cols = 120; rows = 24;
    onScreen: (() => void) | undefined;
    private pasted = '';
    async start() { this.exited = false; }
    text() { return `${BANNER}\n${world.history}\n${RULE}\n❯ ${world.composer}\n${RULE}\n${FOOTER}`; }
    lines() { return this.text().split('\n'); }
    write(data: string) {
      world.typed.push(data);
      if (data === '\r') { world.sent.push(this.pasted); world.history += `\n❯ ${this.pasted.split('\n').join('\n  ')}`; world.composer = ''; return; }
      // A bracketed paste; a non-ASCII character goes in as Win32 key events on Windows.
      this.pasted = data.slice(6, -6).replace(/\x1b\[0;0;0;0;0;1_/g, '').replace(/\x1b\[0;0;(\d+);1;0;1_/g, (_m, unit: string) => String.fromCharCode(Number(unit)));
      const further = this.pasted.split('\n').length - 1;
      world.composer = further ? `[Pasted text #1 +${further} lines]` : this.pasted;
    }
    resize() { world.resizes++; }
    onOutput(listener: (chunk: string) => void) { world.watchers.add(listener); return () => { world.watchers.delete(listener); }; }
    async close() { world.closed++; this.exited = true; }
  },
}));
vi.mock('../cli/providers/claude/conversation/record.js', async (original) => ({
  ...(await original<typeof import('../cli/providers/claude/conversation/record.js')>()),
  ClaudeConversationRecord: class {
    constructor(cwd: string, id: string, private readonly onRow: (row: unknown) => void) { world.session = { id, cwd }; }
    async poll() { while (world.rows.length) this.onRow(world.rows.shift()); }
  },
}));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));

import { CliPool } from './cliPool.js';
import { ConversationService } from './conversation.js';
import { EventBus } from '../core/eventBus.js';
import { defaultPersonaConfig } from '../personas/defaults.js';
import type { PersonaModule } from '../personas/module.js';
import type { PersonaConfig } from '../personas/types.js';
import { bindPtySocket, resolvePtySource, type PtySocket } from '../server/routes/pty.js';

let root: string;
let pool: CliPool;
let svc: ConversationService;
const spoken: string[] = [];
const modules: PersonaModule[] = [];
let n = 0, declared = false;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-claude-speech-'));
  await mkdir(join(root, 'tovar'), { recursive: true });
  await writeFile(join(root, 'tovar', 'CLAUDE.md'), 'You are Tovar.', 'utf8');
  const base = defaultPersonaConfig('tovar', 'Tovar', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  const persona: PersonaConfig = { ...base, avatar: { ...base.avatar, enabled: true }, cli: { ...base.cli, command: 'claude', args: ['--model', 'sonnet', '--effort', 'low'] } };
  pool = new CliPool({ bus: new EventBus(), sessionsDir: join(root, 'sessions'), personasDir: root, activePersona: () => persona });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 4_000 });
  const real = (pool as unknown as { createModule: (...args: unknown[]) => PersonaModule }).createModule.bind(pool);
  (pool as unknown as { createModule: (...args: unknown[]) => PersonaModule }).createModule = (...args) => { const mod = real(...args); modules.push(mod); return mod; };
  svc = new ConversationService({ pool, fillerAcks: () => false, speak: (text) => spoken.push(text), thinking: () => undefined });
});
afterEach(async () => {
  pool.stopAll();
  for (const mod of modules.splice(0)) await mod.stopAndWait().catch(() => undefined);
  Object.assign(world, { history: '', composer: '', closed: 0, resizes: 0 });
  world.typed.length = 0;
  world.sent.length = 0; world.rows.length = 0; world.watchers.clear(); spoken.length = 0; n = 0; declared = false;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** The line Nakama submitted for the turn now open has gone in. */
const submitted = (count: number) => vi.waitFor(() => expect(world.sent).toHaveLength(count), { timeout: 6_000, interval: 10 });
const own = () => ({ sessionId: world.session.id, cwd: world.session.cwd });
/** The record takes the line that was sent: its receipt, and on the session's first turn the (empty) tool list. */
function received(): string {
  const uuid = `u${++n}`;
  world.rows.push({ type: 'user', ...own(), uuid, parentUuid: null, message: { role: 'user', content: `\n\n<pasted_content id="04a7">\n${world.sent.at(-1)}\n</pasted_content id="04a7">\n` } });
  if (!declared) { declared = true; world.rows.push({ type: 'api-request-shape', sessionId: world.session.id, shapeHash: 'h1', shape: { system: [], tools: [] } }); }
  // The request of this turn: the answer row names it by `requestRef`, as every live answer row does.
  world.rows.push({ type: 'api-request', sessionId: world.session.id, id: `request-of-${uuid}`, shapeHash: 'h1', params: {} });
  return uuid;
}
/** The record holds the answer to the turn whose receipt is `parent`, and its end. */
function answered(parent: string, words: string): void {
  const uuid = `u${++n}`;
  world.rows.push({ type: 'assistant', ...own(), uuid, parentUuid: parent, requestRef: `request-of-${parent}`, message: { role: 'assistant', content: [{ type: 'text', text: `🎤 Reply:\n${words}\n🎤 End` }], stop_reason: 'end_turn' } },
    { type: 'system', subtype: 'turn_duration', isMeta: true, ...own(), uuid: `u${++n}`, parentUuid: uuid });
}
/** How Claude paints a finished answer under its prompt. */
const painted = (words: string) => `\n\n● 🎤 Reply:\n  ${words}\n  🎤 End\n\n✻ Worked for 1s · done`;
/** The terminal writes bytes: whoever watches it (Open CLI) is handed them. */
const bytes = (chunk: string) => { for (const watcher of [...world.watchers]) watcher(chunk); };

describe('a Claude persona\'s answers at the say path', () => {
  it('the same answer twice is spoken twice, each once and whole', async () => {
    const first = svc.converse('Is water wet?');
    await submitted(1);
    answered(received(), 'Yes.');
    expect(await first).toEqual({ ok: true, reply: 'Yes.' });
    world.history += painted('Yes.');

    const second = svc.converse('Is fire hot?');
    await submitted(2);
    answered(received(), 'Yes.');
    expect(await second).toEqual({ ok: true, reply: 'Yes.' });

    expect(spoken).toEqual(['Yes.', 'Yes.']);
    expect(modules).toHaveLength(1); // one session served both
    expect(world.sent[0]).toContain('Is water wet?');
    expect(world.sent[1]).toContain('Is fire hot?');
  });

  it('an old answer painted again after a new prompt went in is never spoken: only the record\'s answer is', async () => {
    const first = svc.converse('Is water wet?');
    await submitted(1);
    answered(received(), 'Yes.');
    await first;
    world.history += painted('Yes.');
    expect(spoken).toEqual(['Yes.']);

    const second = svc.converse('Is the moon made of cheese?');
    await submitted(2);
    const receipt = received();
    // The screen redraws: the old answer stands again under the new prompt, on the screen the session reads and in
    // the bytes Open CLI watches. The record has not answered yet.
    world.history += painted('Yes.');
    bytes('\x1b[2J\r\n● 🎤 Reply:\r\n  Yes.\r\n  🎤 End\r\n');
    bytes('🎤 Reply: Yes. 🎤 End\n');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(spoken).toEqual(['Yes.']); // nothing new was said

    answered(receipt, 'No.');
    expect(await second).toEqual({ ok: true, reply: 'No.' });
    expect(spoken).toEqual(['Yes.', 'No.']);
  });

  it('a Claude session hands no phrase over while it writes: nothing is read off its screen for speech', async () => {
    const heard: string[] = [];
    const turn = svc.converse('Tell me about the boss fight.');
    await submitted(1);
    modules[0]!.onSpeech((phrase) => heard.push(phrase));
    const receipt = received();
    await vi.waitFor(() => expect(world.rows).toHaveLength(0), { timeout: 3_000, interval: 10 });
    // The whole answer is on the screen, markers and all, before the record ends the turn.
    world.history += painted('That final leap was the best part. Chat loved it.');
    bytes('● 🎤 Reply:\r\n  That final leap was the best part. Chat loved it.\r\n  🎤 End\r\n');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect([heard, spoken]).toEqual([[], []]);

    answered(receipt, 'That final leap was the best part. Chat loved it.');
    expect(await turn).toEqual({ ok: true, reply: 'That final leap was the best part. Chat loved it.' });
    expect(heard).toEqual([]);
    expect(spoken).toEqual(['That final leap was the best part. Chat loved it.']);
  });
});

// ── Open CLI on the same session: the real route's own functions, recording sockets ────────────────
/** A socket that records what it is sent and lets the test send it frames, as a browser would. */
function recordingSocket() {
  const sent: string[] = [], listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const socket: PtySocket = { readyState: 1, send: (data) => { sent.push(data); }, close: () => undefined, ping: () => undefined, terminate: () => undefined,
    on: (event, listener) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]); } };
  return { socket, sent, frame: (message: unknown) => { for (const l of listeners.get('message') ?? []) l(typeof message === 'string' ? message : JSON.stringify(message)); },
    close: () => { for (const l of listeners.get('close') ?? []) l(); } };
}

describe('Open CLI on a Claude persona\'s voice CLI', () => {
  it('is the session\'s own terminal through the route: its bytes go out, and nothing a viewer sends reaches the session', async () => {
    const first = svc.converse('Is water wet?');
    await submitted(1);
    bytes('the banner and the first prompt');
    // The route's own resolution: the conversation CLI is a role CLI, so it is a viewer, never typed into.
    const deps = { manager: { get: () => null }, roleTerminal: (id: string) => pool.terminal(id) };
    const resolved = resolvePtySource('tovar.conversation', deps)!;
    expect(resolved.acceptInput).toBe(false);
    const early = recordingSocket();
    bindPtySocket(early.socket, resolved.source, { label: 'tovar.conversation', acceptInput: resolved.acceptInput });

    const before = [...world.typed];
    // Everything a page could send, mid-turn: typed input (shell mode included), a resize, a redraw, junk.
    for (const frame of [{ type: 'input', data: '!whoami\r' }, { type: 'input', data: '\x03' }, { type: 'input', data: '/exit\r' },
      { type: 'resize', cols: 80, rows: 20 }, { type: 'resize', cols: 300, rows: 100 }, { type: 'redraw' }, 'not json', { data: 'x' }]) early.frame(frame);
    expect(world.typed).toEqual(before);
    expect(world.resizes).toBe(0);

    bytes('\r\n● the answer, painted');
    expect(early.sent).toEqual(['\r\n● the answer, painted']); // the terminal's own bytes, and none of Nakama's "Input:" text
    answered(received(), 'Yes.');
    expect(await first).toEqual({ ok: true, reply: 'Yes.' }); // the turn was not disturbed
    expect(spoken).toEqual(['Yes.']);

    early.close();
    bytes('after the viewer left');
    expect(early.sent).toHaveLength(1);
    expect(world.typed).toEqual(before);
  });

  it('the persona\'s own id is not the voice CLI, and an unknown id resolves to nothing', async () => {
    const turn = svc.converse('hello');
    await submitted(1);
    const deps = { manager: { get: () => null }, roleTerminal: (id: string) => pool.terminal(id) };
    expect(resolvePtySource('tovar', deps)).toBeNull();
    expect(resolvePtySource('tovar.data', deps)).toBeNull();
    answered(received(), 'Hi.');
    await turn;
  });
});
