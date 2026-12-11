/** A turn brain's answer is never a repaint. A PTY brain repaints its screen and can show an old reply block again,
 *  so the decoder drops a reply it already delivered in this start. A turn brain (Codex, Grok) runs one process per
 *  turn and hands over one finished answer, so the same words twice are two answers. The pool, the manager, the
 *  module, the providers and the decoder are the real ones; only the process boundary is captured. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// A locked Claude terminal role releases a reply only on its record (it fails closed). This file's terminal is a
// fake with no CLI to write one, so it is given the shared double of a healthy CLI's record.
import { healthyClaudeRecord } from '../testSupport/claudeRecordDouble.js';
// A per-turn Codex role releases an answer only on the turn's own record (it fails closed too). The fake process
// writes none, so each Codex turn is given the shared double of a healthy turn's record, under a scratch home.
import { healthyCodexTurn } from '../testSupport/codexRecordDouble.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliPool } from '../avatar/cliPool.js';
import { EventBus } from '../core/eventBus.js';
import { PersonaManager } from './manager.js';
import { defaultPersonaConfig } from './defaults.js';
import { ReplyDecoder, type DecoderBlock } from './decoder.js';
import type { PersonaConfig } from './types.js';
import type { PersonaStore } from './store.js';

const launches = vi.hoisted(() => ({ pty: vi.fn(), exec: vi.fn() }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: launches.pty }));
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawn: launches.exec,
}));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/version.js', () => ({ readCliVersion: async () => '99.0.0' }));
// The per-turn route of a turn brain.
// The Codex conversation role runs on a held session; what this file pins is the per-turn route, which
// a turn brain with no session still takes for every role. So Codex's session is taken away here, on purpose.
vi.mock('../cli/providers/codex/index.js', async importOriginal => {
  const real = await importOriginal<typeof import('../cli/providers/codex/index.js')>();
  return { ...real, codexProvider: { ...real.codexProvider, conversation: undefined } };
});

/** The bounds of this file: every wait is on a condition, and its bound is a
 *  ceiling a busy machine never reaches, never a guess at how long an idle one takes. A hung turn still fails. */
const WAIT = { timeout: 15_000, interval: 5 } as const;
const REPLY_WAIT_MS = 20_000;

type Child = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => void; cwd: string };

/** The thread id Grok's init frame names. Its conversation role resumes this thread on every later turn, each turn
 *  still one process, so a turn without it is stopped before it spawns. */
const GROK_THREAD = '0f3c2a1e-7b4d-4c8e-9a6f-2d1e5b7c9a30';

/** What each turn CLI prints for one finished answer. */
const EVENTS: Record<string, (answer: string) => string[]> = {
  codex: (answer) => [JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: answer } }), '{"type":"turn.completed"}'],
  grok: (answer) => [JSON.stringify({ type: 'system', subtype: 'init', session_id: GROK_THREAD, tools: [] }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer })],
};

describe('the same answer twice in one session', () => {
  let root: string;
  let persona: PersonaConfig;
  let pool: CliPool | undefined;
  let manager: PersonaManager | undefined;
  const children: Child[] = [];
  let screen: ((chunk: string) => void) | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-repeat-answer-'));
    vi.stubEnv('USERPROFILE', root); vi.stubEnv('HOME', root);
    children.length = 0; screen = undefined; pool = undefined; manager = undefined;
    launches.exec.mockReset(); launches.pty.mockReset();
    launches.exec.mockImplementation((_command: string, _args: string[], options: { cwd: string }) => {
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {}, cwd: options.cwd }) as Child;
      children.push(child);
      return child;
    });
    launches.pty.mockImplementation(() => {
      const events = new EventEmitter();
      return { pid: 4242, pty: {}, resize() {}, write() {},
        kill: () => events.emit('exit', { exitCode: 0 }),
        onData: (listener: (chunk: string) => void) => { screen = listener; return () => {}; },
        onExit: (listener: (...args: unknown[]) => void) => { events.on('exit', listener); return () => events.off('exit', listener); },
      };
    });
    persona = defaultPersonaConfig('tovar', 'Tovar', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
    await mkdir(join(root, 'tovar'), { recursive: true });
    await writeFile(join(root, 'tovar', persona.claudeMdPath), 'You are a friendly text companion.');
  });
  afterEach(async () => {
    for (const child of children.splice(0)) { child.emit('exit', 0); child.emit('close', 0); }
    pool?.stopAll();
    for (const mod of manager?.list() ?? []) await mod.stopAndWait();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });

  const wrapped = (text: string) => `${persona.responseFormat.openMarker}\n${text}\n${persona.responseFormat.closeMarker}`;

  /** Let the process the turn spawned print one finished answer and exit. */
  async function finish(index: number, command: string, text: string): Promise<void> {
    await vi.waitFor(() => expect(children.length).toBeGreaterThan(index), WAIT);
    await new Promise((resolve) => setImmediate(resolve));
    const child = children[index]!;
    // Changed on purpose: the double writes the completion row, which carries the answer.
    if (command === 'codex') child.stdout.write(healthyCodexTurn(root, child.cwd, wrapped(text)) +'\n');
    for (const line of EVENTS[command]!(wrapped(text))) child.stdout.write(line + '\n');
    await new Promise((resolve) => setImmediate(resolve));
    child.emit('exit', 0); child.emit('close', 0);
  }

  it.each(['codex', 'grok'])('(a) a %s turn that answers the same words again is delivered, and the turn completes', async (command) => {
    persona.cli = { ...persona.cli, command, args: [] };
    pool = new CliPool({ bus: new EventBus(), sessionsDir: join(root, 'sessions'), personasDir: root, activePersona: () => persona, safeMode: () => true });
    pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: REPLY_WAIT_MS });
    const first = pool.submit('conversation', 'Is chat calm?');
    await finish(0, command, 'Yes.');
    await expect(first).resolves.toMatchObject({ ok: true, reply: 'Yes.' });
    const second = pool.submit('conversation', 'Still calm?');
    await finish(1, command, 'Yes.');
    await expect(second).resolves.toMatchObject({ ok: true, reply: 'Yes.' });
    const third = pool.submit('conversation', 'And now?');
    await finish(2, command, 'Yes.');
    await expect(third).resolves.toMatchObject({ ok: true, reply: 'Yes.' });
    // Every turn was its own process; Grok's later ones resume the first turn's thread.
    expect(launches.exec).toHaveBeenCalledTimes(3);
    if (command === 'grok') for (const call of launches.exec.mock.calls.slice(1)) expect(call[1]).toEqual(expect.arrayContaining(['-r', GROK_THREAD]));
  });

  it('(b) a PTY brain that repaints an old reply block does not deliver it again', async () => {
    persona.cli = { ...persona.cli, command: 'claude', args: [] };
    manager = new PersonaManager({ claudeRecord: healthyClaudeRecord(), store: { read: async () => persona } as unknown as PersonaStore,
      bus: new EventBus(), personasDir: root, sessionsDir: join(root, 'sessions'), safeMode: () => true });
    const mod = await manager.spawn(persona.id);
    expect(mod.submitPrompt).toBeUndefined(); // a PTY brain: typed into, read off the screen
    const blocks: DecoderBlock[] = [];
    mod.onDecoderBlock((block) => blocks.push(block));
    await vi.waitFor(() => expect(screen).toBeDefined(), WAIT);
    const { openMarker, closeMarker } = persona.responseFormat;
    screen!(`\x1b[2J\x1b[1;1H${openMarker} Yes. ${closeMarker}\r\n`);
    expect(blocks.map((b) => b.text)).toEqual(['Yes.']);
    // The whole screen is painted again: the old block arrives a second time, at fresh offsets.
    screen!(`\x1b[2J\x1b[1;1H${openMarker} Yes. ${closeMarker}\r\n\x1b[3;1H> `);
    expect(blocks.map((b) => b.text)).toEqual(['Yes.']);
    screen!(`\x1b[5;1H${openMarker} Something new. ${closeMarker}\r\n`);
    expect(blocks.map((b) => b.text)).toEqual(['Yes.', 'Something new.']);
  });
});

describe('ReplyDecoder and repaints', () => {
  const markers = { openMarker: '<Reply>', closeMarker: '</Reply>', skipMarker: '<Skip>' };
  const decode = (options: object, chunks: string[]) => {
    const blocks: string[] = [];
    const decoder = new ReplyDecoder({ ...markers, ...options, onBlock: (b) => blocks.push(b.text) });
    for (const chunk of chunks) decoder.feed(chunk);
    decoder.dispose();
    return blocks;
  };
  const twice = ['<Reply>Yes.</Reply>\n', '<Reply>Yes.</Reply>\n'];

  it('(b) by default a stream is a screen that repaints: a reply already delivered is dropped', () => {
    expect(decode({}, twice)).toEqual(['Yes.']);
    expect(decode({ repaints: true }, twice)).toEqual(['Yes.']);
  });

  it('(a) told its stream never repaints, it delivers every reply block, the same words included', () => {
    expect(decode({ repaints: false }, twice)).toEqual(['Yes.', 'Yes.']);
  });
});
