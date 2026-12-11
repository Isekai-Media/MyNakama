import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// A locked Claude terminal role releases a reply only on its record (it fails closed). This file's terminal is a
// fake with no CLI to write one, so it is given the shared double of a healthy CLI's record.
import { healthyClaudeRecord } from '../../testSupport/claudeRecordDouble.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = vi.hoisted(() => ({
  data: (_text: string) => {}, exit: () => {},
  reading: false, swallow: true, silent: false, input: '', writes: [] as string[], queued: [] as string[], users: [] as string[],
}));
function consume(text: string) {
  if (text !== '\r') {
    cli.input += text;
    // A paste that landed paints its first line in place live (no border), even when Enter is lost.
    if (cli.silent) cli.data(`\x1b[8;3H${text.split('\n')[0]}`);
    return;
  }
  if (cli.silent) return;
  if (cli.swallow) {
    cli.swallow = false;
    cli.data(`[Pasted text #1 +${cli.input.split('\n').length} lines]\x1b[K\x1b[10;3Hpaste again to expand\x1b[8;28H`);
    return;
  }
  const submitted = cli.input.replace(/^\x1b\[200~/, '').replace(/\x1b\[201~$/, '');
  const answer = submitted.match(/exactly: ([^\n]+)/)?.[1] ?? 'hello';
  cli.users.push(submitted);
  cli.input = '';
  cli.data(box('', 'esc to interrupt'));
  setTimeout(() => cli.data(`\nReply: ${answer} End\n` + box()), 20);
}
const box = (input = '', footer = '') => `\n────────\n❯ ${input}\n────────\n${footer}`;
vi.mock('./client.js', () => ({ spawnPtyProcess: () => ({
  pid: 4242, pty: { cols: 120 }, resize() {}, kill: () => cli.exit(),
  onData(listener: typeof cli.data) { cli.data = listener; listener(box()); return () => {}; },
  onExit(listener: (event: { exitCode: number }) => void) { cli.exit = () => listener({ exitCode: 0 }); return () => {}; },
  write(text: string) {
    cli.writes.push(text);
    if (!cli.reading) { cli.queued.push(text); return; }
    consume(text);
  },
}) }));
vi.mock('../resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
// The fake native CLI publishes a user record only when it actually consumes Enter.
// Real disk parsing and module identity binding are covered by inputReceipt and inputReceiptWiring.
vi.mock('./inputReceipt.js', () => ({ ClaudeInputReceipt: class {
  async checkpoint() { return cli.users.length; }
  async verify(after: number, text: string) {
    const records = cli.users.slice(after);
    return !records.length ? 'pending' : records.length === 1 && records[0] === text ? 'match' : 'mismatch';
  }
} }));
vi.mock('../providers/registry.js', async (original) => ({ ...(await original<typeof import('../providers/registry.js')>()), prepareLaunch: async () => ({ locked: true }), hardenCliArgs: (_: string, args: string[]) => ({ args, notes: [] }) }));
import { PersonaModule } from '../../personas/module.js';
import { defaultPersonaConfig } from '../../personas/defaults.js';
import { ChatDispatcher } from '../../stream/chat/dispatcher.js';
import { CliCanary } from '../canary.js';
import { CliPool } from '../../avatar/cliPool.js';
import { EventBus } from '../../core/eventBus.js';

let root: string;
let mod: PersonaModule;
let bus: EventBus;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-first-submit-'));
  vi.useFakeTimers();
  Object.assign(cli, { reading: false, swallow: true, silent: false, input: '', writes: [], queued: [], users: [] });
  bus = new EventBus();
  mod = new PersonaModule({ claudeRecord: healthyClaudeRecord(), bus, cwd: root, sessionsDir: join(root, 'sessions'),
    captureCliSession: async () => ({ id: 'first', command: 'claude', version: '2.1.289' }),
    persona: { ...defaultPersonaConfig('host', 'Host', {
      cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 },
    }),
      responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip:' },
    },
  });
  await mod.start();
});
afterEach(async () => {
  mod.stop(); vi.useRealTimers();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
function dispatcher(canary?: CliCanary) {
  return new ChatDispatcher({ bus, manager: { list: () => [mod] } as never,
    viewers: { touch: async () => null } as never, sb: { connected: true } as never, canary });
}
function readLoop() {
  cli.reading = true;
  for (const text of cli.queued.splice(0)) consume(text);
}
function send(id: string) {
  bus.publish({ type: 'chat.message', chat: { id, ts: Date.now(), platform: 'twitch', username: id, displayName: id, message: 'host hello', test: true } });
}
it('passes the real two-viewer self-check immediately after Start despite a late reader and swallowed Enter', async () => {
  const settings = { get: () => ({ cliProofs: {} }), proveCli: vi.fn(async () => {}) };
  const canary = new CliCanary(settings as never, bus, async () => '2.1.289');
  dispatcher(canary);
  const pending = canary.check(mod, () => mod, chat => bus.publish({ type: 'chat.message', chat }));
  await vi.advanceTimersByTimeAsync(1500);
  expect(cli.writes).toHaveLength(2); // bytes queue before the CLI consumes them
  readLoop();
  await vi.advanceTimersByTimeAsync(2000);
  expect((await pending).result).toBe('passed');
  expect(settings.proveCli).toHaveBeenCalledOnce();
  expect(cli.writes.filter(text => text === '\r')).toHaveLength(3);
  expect(cli.writes.filter(text => text !== '\r')).toHaveLength(2);
});
it('alerts on a silent submit, retains ownership, and accepts a later viewer after a fresh empty box', async () => {
  const dispatch = dispatcher();
  readLoop(); cli.silent = true;
  send('first');
  await vi.advanceTimersByTimeAsync(6000);
  expect(dispatch.recent()).toContainEqual(expect.objectContaining({ type: 'reply.skipped', chatId: 'first', reason: 'persona_submit_unconfirmed' }));
  expect(mod.recentLifecycle().filter(entry => entry.detail?.reason === 'persona_input_held_alert')).toHaveLength(1);
  expect(mod.recentLifecycle().filter(entry => entry.kind === 'chat_injected')).toHaveLength(0);
  expect(mod.chatInputPending).toBe(true);
  cli.input = ''; cli.silent = false; cli.swallow = false; cli.data(box());
  expect(mod.chatInputPending).toBe(false);
  send('second');
  await vi.advanceTimersByTimeAsync(1000);
  // A mention's reply is spoken only, said to the viewer by name, put first in code (`spokenTo`).
  expect(dispatch.recent()).toContainEqual(expect.objectContaining({ type: 'reply.draft', chatId: 'second', text: 'second, hello' }));
  expect(cli.writes.every(text => text === '\r' || text.includes('[chat from'))).toBe(true);
});

it('the shared pool seam quarantines an unconfirmed paste until an empty repaint', async () => {
  const pool = new CliPool({ claudeRecord: healthyClaudeRecord(), bus, sessionsDir: root, personasDir: root,
    activePersona: () => mod.persona, createModule: () => mod });
  pool.registerRole({ role: 'conversation', label: 'Conversation', replyWaitMs: 10_000 });
  readLoop(); cli.silent = true;
  const first = pool.submit('conversation', promptForPool);
  await vi.advanceTimersByTimeAsync(6000);
  expect((await first).error).toContain('persona_submit_unconfirmed');
  const writes = [...cli.writes];
  expect((await pool.submit('conversation', 'next')).error).toContain('persona_turn_unsettled');
  expect(cli.writes).toEqual(writes);
  cli.input = ''; cli.silent = false; cli.swallow = false; cli.data(box());
  const second = pool.submit('conversation', 'next');
  await vi.advanceTimersByTimeAsync(1000);
  expect(await second).toMatchObject({ ok: true, reply: 'hello' });
  pool.stopAll();
});
const promptForPool = 'first\n\nsecond';

it('does not recover a paste after a pool turn expires while the reader is still starting', async () => {
  const pool = new CliPool({ claudeRecord: healthyClaudeRecord(), bus, sessionsDir: root, personasDir: root,
    activePersona: () => mod.persona, createModule: () => mod });
  pool.registerRole({ role: 'conversation', label: 'Conversation', replyWaitMs: 200 });
  const pending = pool.submit('conversation', promptForPool);
  await vi.advanceTimersByTimeAsync(300);
  expect((await pending).ok).toBe(false);
  const writes = [...cli.writes];
  readLoop();
  await vi.advanceTimersByTimeAsync(1000);
  expect(cli.writes).toEqual(writes);
  expect(cli.writes).toEqual(['\x1b[200~' + promptForPool + '\x1b[201~', '\r']);
  pool.stopAll();
});
