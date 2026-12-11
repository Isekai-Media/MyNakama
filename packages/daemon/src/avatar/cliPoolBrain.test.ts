import { afterEach, expect, it, vi } from 'vitest';
import { CliPool, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import { withTier } from '../cli/tiers.js';
import type { PersonaConfig } from '../personas/types.js';
const pools: CliPool[] = [];
afterEach(() => pools.splice(0).forEach(p => p.stopAll()));
function setup() {
  let persona = { id: 'host', cli: { command: 'claude', args: ['--model', 'opus'], cwd: null, env: {} } } as PersonaConfig;
  const modules: Array<PoolModule & { config: PersonaConfig; answer(text: string): void; submitPrompt: ReturnType<typeof vi.fn>; stopAndWait: ReturnType<typeof vi.fn> }> = [];
  const pool = new CliPool({ bus: new EventBus(), personasDir: 'p', sessionsDir: 's', activePersona: () => persona,
    createModule(config) {
      const listeners = new Set<(b: any) => void>();
      const mod = { config, id: config.id, state: 'stopped', bytesSeen: 0, readiness: { state: 'ready' } as const,
        start: async () => { mod.state = 'running'; }, stop: () => { mod.state = 'stopped'; },
        stopAndWait: vi.fn(async () => { mod.state = 'stopped'; }), write: () => {}, submitPrompt: vi.fn(async () => {}),
        onDecoderBlock: (fn: (b: any) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
        answer: (text: string) => listeners.forEach(fn => fn({ kind: 'reply', text })),
      };
      modules.push(mod); return mod;
    } });
  pools.push(pool);
  for (const role of ['conversation', 'data', 'analyst']) pool.registerRole({ role, label: role, replyWaitMs: 1000,
    ...(role === 'analyst' ? { launch: (p: PersonaConfig) => ({ ...p, cli: withTier(p.cli, 'small') }) } : {}) });
  return { pool, modules, change: () => persona = { ...persona, cli: { ...persona.cli, command: 'codex', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low'] } } };
}
it('cancels active and queued replies, replaces active roles, and keeps analyst on its small model', async () => {
  const { pool, modules, change } = setup();
  const first = pool.submit('conversation', 'first');
  const queued = pool.submit('conversation', 'queued');
  pool.warm('analyst');
  await vi.waitFor(() => expect(modules[0]!.submitPrompt).toHaveBeenCalledOnce());
  const swap = await pool.beginBrainReplacement('host');
  modules[0]!.answer('late');
  expect((await first).ok).toBe(false); expect((await queued).ok).toBe(false);
  await swap.restart(change()); swap.release();
  expect(modules.slice(2).map(m => m.config.cli.command)).toEqual(['codex', 'codex']);
  expect(modules.at(-1)!.config.cli.args).toContain('gpt-5.6-luna');
  expect(pool.list().find(r => r.role === 'data')?.state).toBe('idle');
  expect(modules[0]!.submitPrompt).toHaveBeenCalledOnce();
});
it('waits for actual role closure and does not restart an evicted role', async () => {
  const { pool, modules, change } = setup(); pool.warm('data');
  await vi.waitFor(() => expect(modules[0]!.state).toBe('running'));
  modules[0]!.stop();
  let close!: () => void;
  modules[0]!.stopAndWait.mockImplementation(() => new Promise<void>(r => { close = r; }));
  let resolved = false;
  const pending = pool.beginBrainReplacement('host').then(s => { resolved = true; return s; });
  await Promise.resolve(); expect(resolved).toBe(false);
  close(); const swap = await pending; await swap.restart(change()); swap.release();
  expect(modules).toHaveLength(1); expect(modules[0]!.state).toBe('stopped');
});
