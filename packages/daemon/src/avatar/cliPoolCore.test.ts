/**
 * The core seats in the pool (brain topology S1a): a `core` role lives as long as its companion is On, whatever its
 * idle window says, and every new process of a role is told to whoever briefs it (`onSpawn`), so a seat that came
 * back is briefed again. Off, a core role is evicted like any other.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliPool, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';

class TurnModule implements PoolModule {
  state = 'stopped'; bytesSeen = 0; starts = 0; stops = 0; detail: string | undefined;
  prompts: string[] = [];
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string) {}
  get conversationSession(): boolean { return false; }
  readonly holdsSession = false;
  async start(): Promise<void> { this.starts++; this.state = 'running'; }
  stop(): void { this.stops++; this.state = 'stopped'; }
  async stopAndWait(): Promise<void> { this.stop(); }
  write(): void { throw Error('a turn module is never typed into'); }
  get submitPrompt() { return async (text: string) => { this.prompts.push(text); }; }
  observeInput() { return { session: this.starts, offset: 0, inputReady: true, output: '', readiness: { state: 'ready' as const } }; }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  onData(): () => void { return () => undefined; }
  onSpeech(): () => void { return () => undefined; }
  fire(text: string): void { for (const l of this.listeners) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
}

const persona = { id: 'tovar' } as unknown as PersonaConfig;
let pool: CliPool | undefined;
afterEach(() => { pool?.stopAll(); pool = undefined; });

function mkPool(on: { value: boolean }, onSpawn?: (role: string, personaId: string) => void) {
  const modules: TurnModule[] = [];
  pool = new CliPool({ bus: new EventBus(), sessionsDir: '/tmp/sessions', personasDir: '/tmp/personas', activePersona: () => persona,
    isOn: () => on.value, ...(onSpawn ? { onSpawn } : {}),
    createModule: (p) => { const m = new TurnModule(p.id); modules.push(m); return m; } });
  pool.registerRole({ role: 'data', label: 'Data Scientist', replyWaitMs: 5_000, idleEvictMs: 5 * 60_000, core: true });
  pool.registerRole({ role: 'choreographer', label: 'Choreographer', replyWaitMs: 5_000, idleEvictMs: 5 * 60_000 });
  const turn = async (role: string) => {
    const before = modules.filter((m) => m.id === `tovar.${role}`).reduce((n, m) => n + m.prompts.length, 0);
    const sent = pool!.submit(role, { full: 'RULES', brief: 'pointer' });
    let mod!: TurnModule;
    await vi.waitFor(() => { mod = modules.filter((m) => m.id === `tovar.${role}`).find((m) => m.state === 'running')!; expect(modules.filter((m) => m.id === `tovar.${role}`).reduce((n, m) => n + m.prompts.length, 0)).toBe(before + 1); });
    mod.fire('ok');
    expect((await sent).ok).toBe(true);
  };
  return { pool, modules, turn };
}

describe('a core seat while its companion is On', () => {
  it('is never stopped for being idle; a role that is not core is', async () => {
    const on = { value: true };
    const { pool, modules, turn } = mkPool(on);
    await turn('data');
    await turn('choreographer');
    pool.sweepIdle(Date.now() + 60 * 60_000);
    const data = modules.find((m) => m.id === 'tovar.data')!, chor = modules.find((m) => m.id === 'tovar.choreographer')!;
    expect(data.state).toBe('running');
    expect(data.stops).toBe(0);
    expect(chor.state).toBe('stopped');
  });

  it('Off: the core seat is evicted like any other', async () => {
    const on = { value: true };
    const { pool, modules, turn } = mkPool(on);
    await turn('data');
    on.value = false;
    pool.sweepIdle(Date.now() + 60 * 60_000);
    expect(modules.find((m) => m.id === 'tovar.data')!.state).toBe('stopped');
  });
});

describe('onSpawn: a new process is told to its briefer', () => {
  it('once at the first start, and again when the role comes back after an eviction', async () => {
    const on = { value: false };
    const spawned: string[] = [];
    const { pool, turn } = mkPool(on, (role, personaId) => spawned.push(`${role}:${personaId}`));
    await turn('data');
    expect(spawned).toEqual(['data:tovar']);
    pool.sweepIdle(Date.now() + 60 * 60_000);
    await turn('data');
    expect(spawned).toEqual(['data:tovar', 'data:tovar']);
  });

  it('a hook that throws never fails the turn', async () => {
    const { turn } = mkPool({ value: true }, () => { throw new Error('briefer gone'); });
    await turn('data');
  });
});
