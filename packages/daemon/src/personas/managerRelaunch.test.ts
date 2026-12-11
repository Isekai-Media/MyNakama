/** A Settings brain switch keeps one companion on, including legacy multiple-on data. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { PersonaConfig } from './types.js';
import type { CompanionCliChoice } from '../cli/companion.js';

const h = vi.hoisted(() => ({ launches: [] as Array<{ id: string; command: string; args: string[] }> }));
vi.mock('./module.js', () => ({
  PersonaModule: class {
    state = 'stopped';
    constructor(public deps: { persona: PersonaConfig }) {}
    get id() { return this.deps.persona.id; }
    get persona() { return this.deps.persona; }
    updateConfig(persona: PersonaConfig) { this.deps.persona = persona; }
    async start() { h.launches.push({ id: this.id, command: this.deps.persona.cli.command, args: [...this.deps.persona.cli.args] }); this.state = 'running'; }
    async restart() { this.state = 'stopped'; await this.start(); }
    stop() { this.state = 'stopped'; }
    async stopAndWait() { this.stop(); }
  },
}));
import { PersonaManager } from './manager.js';

const persona = (id: string, enabled = true) =>
  ({ id, enabled, claudeMdPath: 'CLAUDE.md', cli: { command: 'claude', args: [], cwd: null, env: {} } }) as unknown as PersonaConfig;
let personas = [persona('dragon'), persona('sable'), persona('off', false)];
let choice: CompanionCliChoice | undefined;
let refuse: (p: PersonaConfig) => string | null = () => null;
const manager = () => new PersonaManager({
  store: {
    read: async (id: string) => structuredClone(personas.find((p) => p.id === id)!),
    list: async () => structuredClone(personas),
    update: async (id: string, patch: Partial<PersonaConfig>) => { personas = personas.map((p) => (p.id === id ? { ...p, ...patch } : p)); return personas.find((p) => p.id === id); },
  } as never,
  bus: {} as never, personasDir: 'personas', sessionsDir: 'sessions', companionCli: () => choice,
  companionGate: async (p) => refuse(p),
});

beforeEach(() => { h.launches = []; choice = undefined; refuse = () => null; personas = [persona('dragon'), persona('sable'), persona('off', false)]; });

it('relaunches the selected running persona on the new brain and stops a legacy duplicate', async () => {
  const m = manager();
  await m.spawn('dragon');
  await m.spawn('sable');
  choice = { cli: 'grok', model: 'grok-4.7-build-fast', effort: 'low' };
  const results = await m.relaunchEnabled();
  expect(results).toEqual([{ id: 'dragon', ok: true }]);
  expect(h.launches.slice(2)).toEqual([
    { id: 'dragon', command: 'grok', args: ['-m', 'grok-4.7-build-fast', '--reasoning-effort', 'low'] },
  ]);
  expect(m.get('dragon')!.state).toBe('running');
  expect(m.get('sable')!.state).toBe('stopped');
  expect(personas.find((p) => p.id === 'sable')!.enabled).toBe(false);
});

it('starts an enabled persona the old brain refused, and never a disabled one', async () => {
  const m = manager();
  choice = { cli: 'codex', model: null, effort: null };
  const results = await m.relaunchEnabled();
  expect(results.map((r) => r.id)).toEqual(['dragon']);
  expect(h.launches.map((l) => [l.id, l.command])).toEqual([['dragon', 'codex']]);
});

it('reports a refused selected persona without silently switching to another identity', async () => {
  const m = manager();
  choice = { cli: 'grok', model: null, effort: null };
  refuse = (p) => (p.id === 'dragon' ? 'Grok CLI is no longer installed.' : null);
  const results = await m.relaunchEnabled();
  expect(results).toEqual([{ id: 'dragon', ok: false, message: 'Grok CLI is no longer installed.' }]);
  expect(h.launches).toEqual([]);
});

it('a first run wakes nothing: a disabled seed stays disabled and no CLI starts', async () => {
  personas = [persona('tovar', false)];
  const m = manager();
  choice = { cli: 'grok', model: null, effort: null };
  expect(await m.companionId()).toBe('tovar');
  const results = await m.relaunchEnabled('tovar');
  expect(results).toEqual([]);
  expect(personas[0]!.enabled).toBe(false);
  expect(h.launches).toEqual([]);
});

it('the companion is the avatar persona, else the first (the panel names the same one)', async () => {
  personas = [persona('sable'), { ...persona('dragon'), avatar: { enabled: true } } as unknown as PersonaConfig];
  expect(await manager().companionId()).toBe('dragon');
});
