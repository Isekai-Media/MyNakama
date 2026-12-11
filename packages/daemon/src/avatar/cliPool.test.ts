import { describe, it, expect, vi } from 'vitest';
import { CliPool, POOL_NO_PERSONA_ERROR, POOL_REPLY_TIMEOUT_ERROR, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';

/** Minimal in-memory stand-in for a PersonaModule — no PTY, fully controllable. */
class FakeModule implements PoolModule {
  state = 'stopped';
  detail?: string;
  pid = 4242;
  bytesSeen = 0;
  writes: string[] = [];
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string) {}
  async start(): Promise<void> {
    this.state = 'running';
  }
  stop(): void {
    this.state = 'stopped';
  }
  write(d: string): void {
    this.writes.push(d);
  }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  fire(kind: 'reply' | 'skip', text: string): void {
    for (const l of this.listeners) l({ kind, text, closedAt: Date.now(), fallback: false } as DecoderBlock);
  }
  /** Prompts injected so far (inject writes the body, then '\r' separately). */
  get prompts(): string[] {
    return this.writes.filter((w) => w !== '\r');
  }
}

const persona = { id: 'tovar' } as unknown as PersonaConfig;

function mkPool() {
  const modules = new Map<string, FakeModule>();
  const pool = new CliPool({
    bus: new EventBus(),
    sessionsDir: '/tmp/sessions',
    personasDir: '/tmp/personas',
    activePersona: () => persona,
    createModule: (p) => {
      const m = new FakeModule(p.id);
      modules.set(p.id, m);
      return m;
    },
  });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000, bootDelayMs: 0 });
  pool.registerRole({ role: 'data', label: 'Data Scientist', replyWaitMs: 5000, bootDelayMs: 0 });
  return { pool, modules };
}

const modFor = (modules: Map<string, FakeModule>, key: string) => modules.get(key)!;

describe('CliPool — the manager pattern (role registry + per-role serialization)', () => {
  it('routes a turn to the role CLI and resolves with the decoded reply', async () => {
    const { pool, modules } = mkPool();
    const turn = pool.submit('conversation', 'hello there');
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation').prompts.length).toBe(1));
    modFor(modules, 'tovar.conversation').fire('reply', 'hey!');
    const r = await turn;
    expect(r.ok).toBe(true);
    expect(r.reply).toBe('hey!');
    expect(r.ms).toBeGreaterThanOrEqual(0);
  });

  it('SERIALIZES turns within one role (the second prompt waits for the first reply)', async () => {
    const { pool, modules } = mkPool();
    const t1 = pool.submit('conversation', 'first');
    const t2 = pool.submit('conversation', 'second');
    const mod = () => modFor(modules, 'tovar.conversation');
    await vi.waitFor(() => expect(mod().prompts.length).toBe(1)); // only 'first' injected
    expect(mod().prompts[0]).toContain('first');
    mod().fire('reply', 'one');
    await t1;
    await vi.waitFor(() => expect(mod().prompts.length).toBe(2)); // now 'second' goes
    mod().fire('reply', 'two');
    expect((await t2).reply).toBe('two');
  });

  it('`begin` is asked when the turn`s place comes up, not while it is queued; false withdraws the turn and it is never sent', async () => {
    const { pool, modules } = mkPool();
    const asked: string[] = [];
    const t1 = pool.submit('conversation', 'first');
    const t2 = pool.submit('conversation', 'second', { begin: () => { asked.push('second'); return false; } });
    const t3 = pool.submit('conversation', 'third', { begin: () => { asked.push('third'); return true; } });
    const mod = () => modFor(modules, 'tovar.conversation');
    await vi.waitFor(() => expect(mod().prompts.length).toBe(1));
    expect(asked).toEqual([]); // both wait behind the first
    mod().fire('reply', 'one');
    await t1;
    expect(await t2).toMatchObject({ ok: false, withdrawn: true });
    await vi.waitFor(() => expect(mod().prompts.length).toBe(2));
    expect(asked).toEqual(['second', 'third']);
    expect(mod().prompts.join('\n')).not.toContain('second');
    mod().fire('reply', 'three');
    expect((await t3).reply).toBe('three');
  });

  it('roles NEVER block each other — a hung data turn does not delay conversation', async () => {
    const { pool, modules } = mkPool();
    const dataTurn = pool.submit('data', 'digest the last hour'); // never answered (hung)
    await vi.waitFor(() => expect(modFor(modules, 'tovar.data').prompts.length).toBe(1));
    const convoTurn = pool.submit('conversation', 'quick question');
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation').prompts.length).toBe(1));
    modFor(modules, 'tovar.conversation').fire('reply', 'fast answer');
    const r = await convoTurn; // resolves while data is still pending
    expect(r.reply).toBe('fast answer');
    modFor(modules, 'tovar.data').fire('reply', 'finally');
    await dataTurn;
  });

  it('a turn times out as a FAILURE (the queue advances; nothing wedges)', async () => {
    const { pool, modules } = mkPool();
    const t1 = pool.submit('conversation', 'will time out', { waitMs: 60 });
    const r1 = await t1;
    expect(r1.ok).toBe(false);
    expect(r1.error).toContain(POOL_REPLY_TIMEOUT_ERROR);
    // the queue is NOT wedged — the next turn still runs
    const t2 = pool.submit('conversation', 'still alive?');
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation').prompts.length).toBe(2));
    modFor(modules, 'tovar.conversation').fire('reply', 'yes');
    expect((await t2).reply).toBe('yes');
  });

  it('unknown role / empty prompt fail fast without spawning anything', async () => {
    const { pool, modules } = mkPool();
    expect((await pool.submit('nope', 'x')).error).toMatch(/unknown role/);
    expect((await pool.submit('conversation', '   ')).error).toMatch(/empty/);
    expect(modules.size).toBe(0);
  });

  it('records per-role latency metrics surfaced via list()', async () => {
    const { pool, modules } = mkPool();
    const t = pool.submit('conversation', 'hi');
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation').prompts.length).toBe(1));
    modFor(modules, 'tovar.conversation').fire('reply', 'yo');
    await t;
    const info = pool.list().find((c) => c.role === 'conversation')!;
    expect(info.label).toBe('Conversation (mic)');
    expect(info.turns).toBe(1);
    expect(info.avgMs).toBeGreaterThanOrEqual(0);
    expect(info.queued).toBe(0);
  });

  it('lists EVERY registered role — unspawned ones show as idle (architecture always visible)', () => {
    const { pool } = mkPool();
    const list = pool.list();
    expect(list.map((c) => [c.role, c.state])).toEqual([
      ['conversation', 'idle'],
      ['data', 'idle'],
    ]);
    expect(list[0]!.label).toBe('Conversation (mic)');
  });

  it('an idle listing becomes live once the role spawns', async () => {
    const { pool, modules } = mkPool();
    const t = pool.submit('conversation', 'hi');
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation').prompts.length).toBe(1));
    modFor(modules, 'tovar.conversation').fire('reply', 'yo');
    await t;
    const list = pool.list();
    expect(list.find((c) => c.role === 'conversation')?.state).toBe('running');
    expect(list.find((c) => c.role === 'data')?.state).toBe('idle'); // still lazy
  });

  it('warm() pre-spawns the role CLI without injecting a prompt', async () => {
    const { pool, modules } = mkPool();
    pool.warm('conversation');
    await vi.waitFor(() => expect(modules.has('tovar.conversation')).toBe(true));
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation').state).toBe('running'));
    expect(modFor(modules, 'tovar.conversation').writes.length).toBe(0);
  });

  it('EVICTS an idle role CLI (RAM back to the game) and lazily respawns on next use', async () => {
    const { pool, modules } = mkPool();
    pool.registerRole({ role: 'ephemeral', label: 'Ephemeral', replyWaitMs: 5000, bootDelayMs: 0, idleEvictMs: 5 * 60_000 });
    const t = pool.submit('ephemeral', 'hi');
    await vi.waitFor(() => expect(modFor(modules, 'tovar.ephemeral').prompts.length).toBe(1));
    modFor(modules, 'tovar.ephemeral').fire('reply', 'yo');
    await t;
    expect(modFor(modules, 'tovar.ephemeral').state).toBe('running');
    pool.sweepIdle(Date.now() + 6 * 60_000); // 6 idle minutes later → evicted
    expect(modFor(modules, 'tovar.ephemeral').state).toBe('stopped');
    const t2 = pool.submit('ephemeral', 'again'); // lazy respawn on next use
    await vi.waitFor(() => expect(modFor(modules, 'tovar.ephemeral').state).toBe('running'));
    await vi.waitFor(() => expect(modFor(modules, 'tovar.ephemeral').prompts.length).toBe(2));
    modFor(modules, 'tovar.ephemeral').fire('reply', 'back');
    expect((await t2).reply).toBe('back');
    pool.stopAll();
  });

  it('never evicts a role with a turn IN FLIGHT (queued>0 guards the sweep)', async () => {
    const { pool, modules } = mkPool();
    pool.registerRole({ role: 'busy', label: 'Busy', replyWaitMs: 60_000, bootDelayMs: 0, idleEvictMs: 60_000 });
    const t = pool.submit('busy', 'long think'); // never answered yet — in flight
    await vi.waitFor(() => expect(modFor(modules, 'tovar.busy').prompts.length).toBe(1));
    pool.sweepIdle(Date.now() + 3 * 60_000); // idle window elapsed… but queued>0
    expect(modFor(modules, 'tovar.busy').state).toBe('running'); // NOT evicted mid-turn
    modFor(modules, 'tovar.busy').fire('reply', 'done');
    await t;
    pool.stopAll();
  });
});

describe('CliPool — the companion CLI choice reaches every role CLI', () => {
  /** The active persona as the manager launches it; a persona restart swaps in the new choice. */
  const launched = (args: string[]) => ({ id: 'dragon', cli: { command: 'claude', args, cwd: null, env: {} } }) as unknown as PersonaConfig;

  function mkChoicePool() {
    let active = launched(['--model', 'opus', '--effort', 'high']);
    const spawns: Array<{ id: string; args: string[] }> = [];
    const created: FakeModule[] = [];
    const pool = new CliPool({
      bus: new EventBus(), sessionsDir: '/tmp/sessions', personasDir: '/tmp/personas',
      activePersona: () => active,
      createModule: (p) => {
        const m = new FakeModule(p.id);
        const start = m.start.bind(m);
        m.start = async () => { spawns.push({ id: p.id, args: [...p.cli.args] }); await start(); };
        created.push(m);
        return m;
      },
    });
    pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000 });
    pool.registerRole({ role: 'data', label: 'Data Scientist', replyWaitMs: 5000 });
    return { pool, spawns, created, restartPersona: (args: string[]) => { active = launched(args); } };
  }
  const runningOf = (created: FakeModule[], id: string) => created.filter((m) => m.id === id && m.state === 'running');

  it('after the persona restarts on Sonnet, every role CLI respawns with --model sonnet', async () => {
    const { pool, spawns, created, restartPersona } = mkChoicePool();
    pool.warm('conversation');
    pool.warm('data');
    await vi.waitFor(() => expect(spawns).toHaveLength(2));
    expect(spawns.every((s) => s.args.includes('opus'))).toBe(true);

    restartPersona(['--model', 'sonnet', '--effort', 'low']);
    pool.warm('conversation');
    const turn = pool.submit('data', 'digest');
    await vi.waitFor(() => expect(spawns).toHaveLength(4));
    expect(spawns.slice(2).map((s) => [s.id, s.args.slice(0, 4)])).toEqual([
      ['dragon.conversation', ['--model', 'sonnet', '--effort', 'low']],
      ['dragon.data', ['--model', 'sonnet', '--effort', 'low']],
    ]);
    // The Opus processes are stopped: exactly one live CLI per role, on Sonnet.
    expect(runningOf(created, 'dragon.conversation')).toHaveLength(1);
    expect(runningOf(created, 'dragon.data')).toHaveLength(1);
    await vi.waitFor(() => expect(created.at(-1)!.prompts).toHaveLength(1));
    created.at(-1)!.fire('reply', 'ok');
    expect((await turn).ok).toBe(true);
  });

  it('keeps a role CLI running when the persona launch is unchanged', async () => {
    const { pool, spawns } = mkChoicePool();
    pool.warm('conversation');
    await vi.waitFor(() => expect(spawns).toHaveLength(1));
    pool.warm('conversation');
    await new Promise((r) => setTimeout(r, 20));
    expect(spawns).toHaveLength(1);
  });

  it('lets a turn already in flight finish on the old CLI before the switch', async () => {
    const { pool, spawns, created, restartPersona } = mkChoicePool();
    const first = pool.submit('conversation', 'first');
    await vi.waitFor(() => expect(created[0]?.prompts).toHaveLength(1));
    restartPersona(['--model', 'sonnet']);
    const second = pool.submit('conversation', 'second');
    created[0]!.fire('reply', 'from opus');
    expect((await first).reply).toBe('from opus');
    await vi.waitFor(() => expect(created[1]?.prompts).toHaveLength(1));
    expect(created[0]!.state).toBe('stopped');
    expect(spawns[1]!.args).toEqual(['--model', 'sonnet']);
    created[1]!.fire('reply', 'from sonnet');
    expect((await second).reply).toBe('from sonnet');
  });
});

describe('CliPool — a turn that may wait for the ready prompt', () => {
  const starting = { state: 'starting', reason: 'not_ready', detail: 'Starting: waiting for the CLI ready prompt' } as const;
  const boot = async (modules: Map<string, FakeModule>, readiness: unknown) => {
    await vi.waitFor(() => expect(modFor(modules, 'tovar.conversation')?.state).toBe('running'));
    const mod = modFor(modules, 'tovar.conversation') as FakeModule & { readiness?: unknown };
    mod.readiness = readiness;
    return mod;
  };

  it('without the option a booting CLI refuses the turn at once, as before', async () => {
    const { pool, modules } = mkPool();
    pool.warm('conversation');
    await boot(modules, starting);
    const r = await pool.submit('conversation', 'hello');
    expect(r.ok).toBe(false); expect(r.error).toContain('role CLI not ready');
  });

  it('with awaitReadyMs the turn holds its place in the chain until the CLI is ready, then runs', async () => {
    const { pool, modules } = mkPool();
    pool.warm('conversation');
    const mod = await boot(modules, starting);
    const first = pool.submit('conversation', 'warm-up', { awaitReadyMs: 5000 });
    const second = pool.submit('conversation', 'spoken turn');
    await new Promise((r) => setTimeout(r, 250));
    expect(mod.prompts).toHaveLength(0);
    mod.readiness = { state: 'ready' };
    await vi.waitFor(() => expect(mod.prompts).toHaveLength(1));
    mod.fire('reply', 'one');
    await expect(first).resolves.toMatchObject({ ok: true, reply: 'one' });
    await vi.waitFor(() => expect(mod.prompts).toHaveLength(2));
    mod.fire('reply', 'two');
    await expect(second).resolves.toMatchObject({ ok: true, reply: 'two' });
  });

  it('a CLI that never becomes ready fails the turn with its own reason once the wait is over', async () => {
    const { pool, modules } = mkPool();
    pool.warm('conversation');
    const mod = await boot(modules, starting);
    const r = await pool.submit('conversation', 'warm-up', { awaitReadyMs: 150 });
    expect(r.ok).toBe(false); expect(r.error).toContain('waiting for the CLI ready prompt');
    expect(mod.prompts).toHaveLength(0);
  });

  it('a CLI blocked on something only the user can clear (the workspace trust prompt) is not waited for', async () => {
    const { pool, modules } = mkPool();
    pool.warm('conversation');
    await boot(modules, { state: 'blocked', reason: 'workspace_trust', detail: 'Needs a one-time trust' });
    const t0 = Date.now();
    const r = await pool.submit('conversation', 'warm-up', { awaitReadyMs: 5000 });
    expect(r.ok).toBe(false); expect(r.error).toContain('workspace_trust');
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

/**
 * The named reason (never a silent wait and a bare 502 about personas): when the Brain's
 * start failed and so no persona is running, the pool's refusal carries the Brain's last failure in its own words,
 * not the bare "no avatar-enabled persona". The converse door's 502 and the spool-up's seat line both read this
 * refusal, so both carry it. It keeps its first words, so a dev event still names it POOL_NO_PERSONA.
 */
describe('CliPool — no persona running says why the Brain did not start', () => {
  const WHY = "Codex's servers are rate-limiting this account (too many requests), so it could not answer. Nothing you said was sent. Wait about 10 minutes and try again.";
  function mkFailingPool(brainStarts: boolean) {
    let active: PersonaConfig | undefined = persona;
    const modules = new Map<string, FakeModule>();
    const pool = new CliPool({
      bus: new EventBus(), sessionsDir: '/tmp/sessions', personasDir: '/tmp/personas',
      activePersona: () => active,
      createModule: (p) => {
        const m = new FakeModule(p.id);
        // The Brain's start fails the way PersonaModule records it: state error, its reason as the detail.
        if (!brainStarts && p.id.endsWith('.conversation')) m.start = async () => { m.state = 'error'; m.detail = WHY; };
        modules.set(p.id, m);
        return m;
      },
    });
    pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 200, bootDelayMs: 0 });
    pool.registerRole({ role: 'data', label: 'Data Scientist', replyWaitMs: 200, bootDelayMs: 0 });
    return { pool, modules, personaOff: () => { active = undefined; } };
  }

  it('RED: the converse door and a seat brief, with no persona running, carry the Brain\'s last failure', async () => {
    const { pool, personaOff } = mkFailingPool(false);
    await pool.submit('conversation', 'hello'); // the Brain's start fails
    personaOff(); // and so the persona is not running
    for (const role of ['conversation', 'data']) {
      const r = await pool.submit(role, 'hello');
      expect(r.ok).toBe(false);
      expect(r.error).toContain(POOL_NO_PERSONA_ERROR);
      expect(r.error).toContain(WHY);
    }
    pool.stopAll();
  });

  it('with no failure on record the refusal stays bare: a persona simply Off says nothing more', async () => {
    const { pool, personaOff } = mkFailingPool(true);
    await pool.submit('conversation', 'hello').catch(() => undefined);
    personaOff();
    expect((await pool.submit('conversation', 'hello')).error).toBe(POOL_NO_PERSONA_ERROR);
    pool.stopAll();
    const fresh = mkFailingPool(false);
    fresh.personaOff();
    expect((await fresh.pool.submit('conversation', 'hello')).error).toBe(POOL_NO_PERSONA_ERROR);
    fresh.pool.stopAll();
  });
});
