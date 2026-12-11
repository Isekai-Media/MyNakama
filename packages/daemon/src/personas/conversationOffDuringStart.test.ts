/**
 * Off reaches a conversation that is still starting (a review's must-fix).
 *
 * The real CliPool, the real PersonaModule and the real CodexConversationSession. Only the two things that would
 * touch the machine are doubles: the supervised terminal and the transcript reader. The module is `spawning` for
 * the whole start (the launch and the canary turn), and `holdsSession` is false until it is `running`, so an Off
 * in that time used to select nothing: the canary passed and the session ran with the persona Off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const IDLE = '› Ask Codex to do anything\n\n  gpt-6-astra low';
/** The status line under the composer. */
const STATUS = '\n\n  gpt-6-astra low';
type Row = { type: string; payload: Record<string, any> };
const world = vi.hoisted(() => ({
  terminals: [] as Array<{ started: number; closed: number; exited: boolean; writes: string[]; log: string[] }>,
  /** Rows the "CLI" wrote; each reader's poll hands them to its session. */
  rows: [] as Array<{ type: string; payload: Record<string, any> }>,
  /** While set, a terminal's start does not finish: the launch is in flight. */
  holdLaunch: undefined as Promise<void> | undefined,
  /** While set, the executable has not been found yet: the module is before its session. */
  holdResolve: undefined as Promise<void> | undefined,
}));

vi.mock('../cli/providers/conversation/terminal.js', () => ({
  CONVERSATION_TERMINAL: { cols: 120, rows: 24 },
  NativeConversationTerminal: class {
    pid = 4242; snapshot = ''; exited = true;
    private me = { started: 0, closed: 0, exited: true, writes: [] as string[], log: [] as string[] };
    constructor() { world.terminals.push(this.me); }
    async start() { await world.holdLaunch; this.me.started++; this.me.log.push('start'); this.exited = this.me.exited = false; }
    /** The composer holds the pasted text whole until Enter: Enter goes in only once the screen shows it. */
    private held: string | undefined;
    text() { return this.held === undefined ? IDLE : `› ${this.held}${STATUS}`; }
    write(data: string) { this.me.writes.push(data); this.held = data === '\r' ? undefined : data.slice(6, -6); }
    resize() { /* nothing */ }
    async close() { this.me.closed++; this.me.log.push('close'); this.exited = this.me.exited = true; }
  },
}));
vi.mock('../cli/providers/codex/conversation/rollout.js', () => ({
  ConversationRollout: class {
    id = 'thread';
    constructor(_cwd: string, private readonly onRecord: (record: unknown) => void) {}
    async poll() { while (world.rows.length) this.onRecord(world.rows.shift()); }
  },
}));
// No Codex runs here: its tool-server list and its `--help` options are what a current Codex prints, and the canary
// key cannot be made, so every start runs the canary (a key that cannot be made fails closed).
vi.mock('../cli/providers/codex/conversation/launch.js', async (original) => ({
  ...(await original<typeof import('../cli/providers/codex/conversation/launch.js')>()), configuredMcpNames: async () => [],
  codexLongOptions: async () => new Set(['--help', '--no-daemon', '--no-alt-screen']),
}));
vi.mock('../cli/providers/codex/conversation/canaryCache.js', async (original) => ({
  ...(await original<typeof import('../cli/providers/codex/conversation/canaryCache.js')>()), canaryKey: async () => undefined,
}));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => { await world.holdResolve; return { command, args, requested: command }; } }));

import { CliPool } from '../avatar/cliPool.js';
import { EventBus } from '../core/eventBus.js';
import { CANARY_PROMPT } from '../cli/providers/codex/conversation/session.js';
import { EXEC_REFUSAL } from '../cli/providers/codex/conversation/safety.js';
import { measured } from '../cli/providers/codex/conversation/__fixtures__/surface.js';
import { defaultPersonaConfig } from './defaults.js';
import type { PersonaModule } from './module.js';
import type { PersonaConfig } from './types.js';

/** The canary turn of a healthy session, as the record shows it. */
const canaryRows = (): Row[] => [
  { type: 'event_msg', payload: { type: 'task_started', turn_id: 'canary' } },
  { type: 'response_item', payload: { type: 'additional_tools', role: 'developer', tools: measured() } },
  { type: 'event_msg', payload: { type: 'item_completed', turn_id: 'canary', thread_id: 'thread', item: { type: 'UserMessage', content: [{ type: 'text', text: CANARY_PROMPT }] } } },
  { type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: "text('x')" } },
  { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'c1', output: EXEC_REFUSAL } },
  { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'canary', last_agent_message: 'checked' } },
];
const deferred = () => { let release!: () => void; const promise = new Promise<void>((resolve) => { release = resolve; }); return { promise, release }; };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let root: string;
let pool: CliPool;
let persona: PersonaConfig;
/** The real modules the pool created, in order. */
const modules: PersonaModule[] = [];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-off-during-start-'));
  await mkdir(join(root, 'tovar'), { recursive: true });
  await writeFile(join(root, 'tovar', 'CLAUDE.md'), 'You are Tovar.', 'utf8');
  const base = defaultPersonaConfig('tovar', 'Tovar', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  persona = { ...base, avatar: { ...base.avatar, enabled: true }, cli: { ...base.cli, command: 'codex', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low'] } };
  const bus = new EventBus();
  bus.subscribe((event) => { void event; });
  pool = new CliPool({ bus, sessionsDir: join(root, 'sessions'), personasDir: root, activePersona: () => persona });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 2_000 });
  const real = (pool as unknown as { createModule: (...args: unknown[]) => PersonaModule }).createModule.bind(pool);
  (pool as unknown as { createModule: (...args: unknown[]) => PersonaModule }).createModule = (...args) => { const mod = real(...args); modules.push(mod); return mod; };
});
afterEach(async () => {
  world.holdLaunch = undefined; world.holdResolve = undefined; world.rows.length = 0;
  pool.stopAll();
  for (const mod of modules.splice(0)) await mod.stopAndWait().catch(() => undefined);
  world.terminals.length = 0;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** The canary's Enter has gone in: the session is waiting on the record. */
const canaryTyped = () => vi.waitFor(() => expect(world.terminals.at(-1)?.writes).toContain('\r'), { timeout: 3_000, interval: 10 });

describe('the real module is `spawning` for the whole start', () => {
  it('fixture sanity: with nothing in the way, On starts the session, the canary passes and it runs', async () => {
    pool.warm('conversation');
    await canaryTyped();
    expect(modules[0]!.state).toBe('spawning');
    expect(modules[0]!.holdsSession).toBe(false); // why the old Off found nothing to end
    world.rows.push(...canaryRows());
    await vi.waitFor(() => expect(modules[0]!.state).toBe('running'), { timeout: 3_000, interval: 10 });
    expect(modules[0]!.holdsSession).toBe(true);
  });
});

describe('Off while the conversation is still starting', () => {
  it('RED: Off during the canary ends it: the tree is closed and awaited, and it never becomes running', async () => {
    pool.warm('conversation');
    await canaryTyped();
    expect(modules[0]!.state).toBe('spawning');
    await pool.endConversations('tovar');
    expect(world.terminals[0]!.closed).toBeGreaterThan(0); // the tree is gone when Off returns
    expect(world.terminals[0]!.exited).toBe(true);
    expect(modules[0]!.state).toBe('stopped');
    world.rows.push(...canaryRows()); // the canary's answer arrives after Off: nobody is left to pass it
    await sleep(300);
    expect(modules[0]!.state).toBe('stopped');
    expect(modules[0]!.holdsSession).toBe(false);
    expect(pool.list().find((cli) => cli.role === 'conversation')?.state).toBe('stopped');
  });

  it('RED: a warm-up turn queued behind the start is dropped: it is never typed and it does not start a new session', async () => {
    pool.warm('conversation');
    const greeting = pool.submit('conversation', 'Say hello.', { awaitReadyMs: 5_000 });
    await canaryTyped();
    await pool.endConversations('tovar');
    world.rows.push(...canaryRows());
    const result = await greeting;
    expect(result.ok).toBe(false);
    await sleep(200);
    expect(world.terminals).toHaveLength(1); // no second session was started for the queued turn
    expect(world.terminals[0]!.started).toBe(1);
    expect(world.terminals[0]!.writes.join('')).not.toContain('Say hello.');
    expect(world.terminals[0]!.writes.filter((data) => data === '\r')).toHaveLength(1); // the canary's Enter, and no other
    expect(modules[0]!.state).toBe('stopped');
  });

  it('RED: Off while the launch itself is in flight: a tree that comes up after the close is closed too', async () => {
    const launch = deferred();
    world.holdLaunch = launch.promise;
    pool.warm('conversation');
    await vi.waitFor(() => expect(world.terminals).toHaveLength(1), { timeout: 3_000, interval: 10 });
    expect(modules[0]!.state).toBe('spawning');
    const off = pool.endConversations('tovar');
    await sleep(30);
    launch.release(); // the terminal finishes starting only now
    await off;
    await sleep(100);
    const terminal = world.terminals[0]!;
    expect(terminal.log.at(-1)).toBe('close'); // closed after it came up
    expect(terminal.exited).toBe(true);
    expect(terminal.writes).toEqual([]); // nothing was ever typed into it
    expect(modules[0]!.state).toBe('stopped');
  });

  it('RED: Off before the session exists (the module still finding its CLI): no session is ever launched', async () => {
    const found = deferred();
    world.holdResolve = found.promise;
    pool.warm('conversation');
    await vi.waitFor(() => expect(modules[0]?.state).toBe('spawning'), { timeout: 3_000, interval: 10 });
    await pool.endConversations('tovar');
    found.release();
    await sleep(200);
    expect(world.terminals.reduce((n, terminal) => n + terminal.started, 0)).toBe(0);
    expect(modules[0]!.state).toBe('stopped');
  });

  it('RED: a warm-up queued while nothing has started yet is dropped by Off', async () => {
    const found = deferred();
    world.holdResolve = found.promise;
    pool.warm('conversation');
    pool.warm('conversation'); // a second warm, queued behind the first start
    await vi.waitFor(() => expect(modules[0]?.state).toBe('spawning'), { timeout: 3_000, interval: 10 });
    await pool.endConversations('tovar');
    found.release();
    await sleep(300);
    expect(world.terminals.reduce((n, terminal) => n + terminal.started, 0)).toBe(0);
    expect(modules[0]!.state).toBe('stopped');
  });

  it('On again after such an Off starts a new conversation, and it runs', async () => {
    pool.warm('conversation');
    await canaryTyped();
    await pool.endConversations('tovar');
    world.rows.length = 0;
    pool.warm('conversation');
    await vi.waitFor(() => expect(world.terminals).toHaveLength(2), { timeout: 3_000, interval: 10 });
    await canaryTyped();
    world.rows.push(...canaryRows());
    await vi.waitFor(() => expect(modules[0]!.state).toBe('running'), { timeout: 3_000, interval: 10 });
    expect(world.terminals[1]!.started).toBe(1);
    expect(world.terminals[0]!.exited).toBe(true);
  });
});
