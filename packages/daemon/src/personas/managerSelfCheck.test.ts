import { expect, it, vi } from 'vitest';
import { PersonaManager } from './manager.js';
import type { PersonaConfig } from './types.js';

function fixture() {
  const saved = { id: 'host', enabled: false, cli: { command: 'claude', args: ['--model', 'sonnet'], cwd: null, env: {} } } as unknown as PersonaConfig;
  const choice = { cli: 'codex' as const, model: 'gpt-6-astra', effort: 'high' };
  const settings = { choice: choice as typeof choice | undefined };
  const update = vi.fn(), gate = vi.fn(async () => null as string | null);
  const manager = new PersonaManager({ store: { read: async () => saved, update } as never,
    bus: {} as never, personasDir: 'personas', sessionsDir: 'sessions', safeMode: () => false,
    companionCli: () => settings.choice, companionGate: gate });
  return { manager, saved, settings, update, gate };
}

it('a stopped persona is checked on the CLI its saved configuration launches, without starting it', async () => {
  const f = fixture();
  expect(await f.manager.checkTarget('host')).toEqual({ command: 'codex', args: ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=high'] });
  expect(f.manager.get('host')).toBeNull();
  expect(f.update).not.toHaveBeenCalled(); expect(f.gate).not.toHaveBeenCalled();
  expect(f.saved.enabled).toBe(false);
});

it('with nothing saved in Settings the target is the persona\'s own CLI and args', async () => {
  const f = fixture(); f.settings.choice = undefined;
  expect(await f.manager.checkTarget('host')).toEqual({ command: 'claude', args: ['--model', 'sonnet'] });
});

it('an explicit persona brain wins over the Settings choice', async () => {
  const f = fixture();
  f.saved.brain = { provider: 'grok', model: 'grok-fixture', effort: 'low' };
  expect(await f.manager.checkTarget('host')).toEqual({ command: 'grok', args: ['-m', 'grok-fixture', '--reasoning-effort', 'low'] });
});

it('a running persona is checked on the CLI its live session runs', async () => {
  const f = fixture();
  const mod = { state: 'running', persona: { cli: { command: 'claude', args: ['--model', 'opus'] } } };
  vi.spyOn(f.manager, 'get').mockReturnValue(mod as never);
  expect(await f.manager.checkTarget('host')).toEqual({ command: 'claude', args: ['--model', 'opus'] });
});
