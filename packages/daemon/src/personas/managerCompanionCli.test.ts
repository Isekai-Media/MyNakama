import { beforeEach, expect, it, vi } from 'vitest';
import type { PersonaConfig } from './types.js';
import type { CompanionCliChoice } from '../cli/companion.js';

/** The real PersonaModule spawns a PTY; this fake records the persona each session launches with. */
const h = vi.hoisted(() => ({ launches: [] as Array<{ command: string; args: string[] }> }));
vi.mock('./module.js', () => ({
  PersonaModule: class {
    state = 'stopped';
    constructor(public deps: { persona: PersonaConfig }) {}
    get persona() { return this.deps.persona; }
    updateConfig(persona: PersonaConfig) { this.deps.persona = persona; }
    async start() { h.launches.push({ command: this.deps.persona.cli.command, args: [...this.deps.persona.cli.args] }); this.state = 'running'; }
    async restart() { this.state = 'stopped'; await this.start(); }
    stop() { this.state = 'stopped'; }
  },
}));
import { PersonaManager } from './manager.js';

const dragon = { id: 'dragon', enabled: true, claudeMdPath: 'CLAUDE.md', cli: { command: 'claude', args: ['--verbose'], cwd: null, env: {} } } as unknown as PersonaConfig;
let choice: CompanionCliChoice | undefined;
const manager = () => new PersonaManager({
  store: { read: async () => structuredClone(dragon), list: async () => [structuredClone(dragon)] } as never,
  bus: {} as never, personasDir: 'personas', sessionsDir: 'sessions', companionCli: () => choice,
});

beforeEach(() => { h.launches = []; choice = undefined; });

it('launches exactly the persona CLI when no companion CLI is chosen', async () => {
  await manager().spawn('dragon');
  expect(h.launches).toEqual([{ command: 'claude', args: ['--verbose'] }]);
});

it('carries the chosen model and effort into the persona session launch command', async () => {
  choice = { cli: 'claude', model: 'sonnet', effort: 'low' };
  await manager().spawn('dragon');
  expect(h.launches).toEqual([{ command: 'claude', args: ['--model', 'sonnet', '--effort', 'low', '--verbose'] }]);
});

it('a switch in Settings takes on the next persona session, with no reinstall', async () => {
  choice = { cli: 'claude', model: 'opus', effort: 'high' };
  const m = manager();
  await m.spawn('dragon');
  choice = { cli: 'claude', model: 'sonnet', effort: 'medium' };
  await m.restart('dragon');
  expect(h.launches.map((l) => l.args.slice(0, 4))).toEqual([
    ['--model', 'opus', '--effort', 'high'],
    ['--model', 'sonnet', '--effort', 'medium'],
  ]);
  expect(m.get('dragon')!.persona.cli.args).toContain('sonnet');
});

it('applies the choice on a persona edit as well', async () => {
  choice = { cli: 'claude', model: 'haiku', effort: null };
  const m = manager();
  await m.applyConfigChange(structuredClone(dragon));
  expect(h.launches[0]!.args).toEqual(['--model', 'haiku', '--verbose']);
});
