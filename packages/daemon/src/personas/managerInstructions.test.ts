import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PersonaConfig } from './types.js';
import type { CompanionCliChoice } from '../cli/companion.js';

/** Records the persona CLI each session launches with (the real module spawns a PTY). */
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

let personasDir: string;
let safe = true;
let choice: CompanionCliChoice | undefined;
const dragon = (cli: Partial<PersonaConfig['cli']> = {}) => ({
  id: 'dragon', enabled: true, claudeMdPath: './CLAUDE.md',
  cli: { command: 'claude', args: ['--verbose'], cwd: null, env: {}, ...cli },
}) as unknown as PersonaConfig;
let persona = dragon();
const manager = () => new PersonaManager({
  store: { read: async () => structuredClone(persona), list: async () => [structuredClone(persona)] } as never,
  bus: {} as never, personasDir, sessionsDir: 'sessions', safeMode: () => safe, companionCli: () => choice,
});
const claudeMd = () => join(personasDir, 'dragon', 'CLAUDE.md');

beforeEach(async () => {
  personasDir = await mkdtemp(join(tmpdir(), 'nakama-instructions-'));
  await mkdir(join(personasDir, 'dragon'), { recursive: true });
  await writeFile(claudeMd(), '🎤 Reply: … 🎤 End');
  h.launches = []; safe = true; choice = undefined; persona = dragon();
});
afterEach(async () => { await rm(personasDir, { recursive: true, force: true }); });

it('a locked-down persona launch carries its CLAUDE.md by --append-system-prompt-file', async () => {
  await manager().spawn('dragon');
  expect(h.launches).toEqual([{ command: 'claude', args: ['--append-system-prompt-file', claudeMd(), '--verbose'] }]);
});

it('the channel holds with a companion choice, ahead of any literal `--` input', async () => {
  choice = { cli: 'claude', model: 'sonnet', effort: 'low' };
  persona = dragon({ args: ['--verbose', '--', 'literal'] });
  await manager().spawn('dragon');
  expect(h.launches[0]!.args).toEqual(['--append-system-prompt-file', claudeMd(), '--model', 'sonnet', '--effort', 'low', '--verbose', '--', 'literal']);
});

it('adds nothing when safe mode is off (the CLI loads CLAUDE.md itself)', async () => {
  safe = false;
  await manager().spawn('dragon');
  expect(h.launches[0]!.args).toEqual(['--verbose']);
});

it('replaces a persona-supplied system prompt with its own instruction file', async () => {
  persona = dragon({ args: ['--append-system-prompt-file', '/elsewhere.md', '--verbose'] });
  await manager().spawn('dragon');
  expect(h.launches[0]!.args).toEqual(['--append-system-prompt-file', claudeMd(), '--verbose']);
});

it('skips the flag when the persona has no instruction file (the CLI would refuse to start)', async () => {
  await rm(claudeMd());
  await manager().spawn('dragon');
  expect(h.launches[0]!.args).toEqual(['--verbose']);
});

it('a custom cwd and claudeMdPath resolve against that cwd', async () => {
  const cwd = join(personasDir, 'custom');
  await mkdir(join(cwd, 'voice'), { recursive: true });
  await writeFile(join(cwd, 'voice', 'persona.md'), 'x');
  persona = { ...dragon({ cwd }), claudeMdPath: 'voice/persona.md' } as PersonaConfig;
  await manager().spawn('dragon');
  expect(h.launches[0]!.args.slice(0, 2)).toEqual(['--append-system-prompt-file', join(cwd, 'voice', 'persona.md')]);
});
