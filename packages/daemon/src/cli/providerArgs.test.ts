import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PtySpawnOptions } from './pty/client.js';
import type { PersonaConfig } from '../personas/types.js';
import type { PersonaStore } from '../personas/store.js';
import { PersonaManager } from '../personas/manager.js';
import { defaultPersonaConfig } from '../personas/defaults.js';
import { EventBus } from '../core/eventBus.js';
import { findCliAdapter } from './adapters.js';
import { hardenCliArgs, prepareLaunch, withLockdownInstructions } from './providers/registry.js';
import { codexPreferences } from './providers/codex/guard.js';
import { grokPreferences } from './providers/grok/guard.js';

// Keep the manager, module, registry, guards and turn protocols real. Capture only
// the final process boundary, so these pins neither invoke a model nor test a fake allowlist.
const launches = vi.hoisted(() => ({ pty: vi.fn(), exec: vi.fn() }));
vi.mock('./pty/client.js', () => ({ spawnPtyProcess: launches.pty }));
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawn: launches.exec,
}));
vi.mock('./resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('./version.js', () => ({ readCliVersion: async () => '99.0.0' }));

describe('provider argument boundary', () => {
  it('Claude accepts only validated model/effort preferences and its owned instructions', () => {
    const args = withLockdownInstructions('claude', [
      '--model=opus', '--effort', 'max', '--new-unsafe-option', 'payload',
      '--append-system-prompt-file', 'foreign.md', '--', '--chrome', 'literal prompt',
    ], 'C:/persona/CLAUDE.md', true);
    // Changed on purpose when every Claude role got an empty tool list: the locked line leads with --safe-mode.
    expect(hardenCliArgs('claude', args, true).args).toEqual([
      '--safe-mode', '--append-system-prompt-file', 'C:/persona/CLAUDE.md', '--model', 'opus', '--effort', 'max',
      '--strict-mcp-config', '--tools=', '--setting-sources', 'project,local', '--permission-mode', 'dontAsk',
    ]);
  });

  it.each(['--chrome', '-oops', '', 'x y', 'a\n--chrome', '$(calc)', 'a;b'])(
    'rejects invalid model values in split and equals forms: %j', value => {
      for (const input of [['--model', value], [`--model=${value}`]]) {
        expect(codexPreferences(input)).toEqual([]);
        expect(grokPreferences(input)).toEqual([]);
        expect(hardenCliArgs('claude', input, true).args).not.toContain('--model');
      }
    });

  it('rejects unknown effort and drops positional/subcommand input', () => {
    const args = hardenCliArgs('claude', ['resume', 'foreign-session', '--effort=anything', '--unknown=secret'], true).args;
    expect(args).not.toContain('--effort');
    expect(args.join(' ')).not.toMatch(/foreign|anything|secret|resume/);
  });

  it('keeps valid preference aliases and last valid choices', () => {
    expect(codexPreferences(['--model=first', '-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=high']))
      .toEqual(['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=high']);
    expect(grokPreferences(['--model=grok-4.7', '--effort=xhigh']))
      .toEqual(['-m', 'grok-4.7', '--reasoning-effort', 'xhigh']);
  });

  it.each(['--model', '--effort', '-m', '-c', '--config', '--reasoning-effort'])(
    'a missing %s value cannot consume the literal-input boundary', flag => {
      const input = [flag, '--', '--model', 'hostile-model', '--append-system-prompt-file', 'hostile.md'];
      expect(codexPreferences(input)).toEqual([]);
      expect(grokPreferences(input)).toEqual([]);
      expect(hardenCliArgs('claude', input, true).args.join(' ')).not.toContain('hostile');
    });

  it('Gemini remains unavailable: no raw config argv or Claude settings substitute for its missing guard', async () => {
    for (const command of ['gemini', 'C:\\tools\\gemini.cmd']) {
      for (const safeOn of [true, false]) {
        expect(() => hardenCliArgs(command, ['--model', 'gemini-model', '--yolo'], safeOn)).toThrow(/not.*supported/i);
        expect(await prepareLaunch(command, 'unused', safeOn)).toMatchObject({ locked: false });
      }
    }
  });
});

describe('persona cli.args at the real launch boundary', () => {
  let root: string;
  let manager: PersonaManager;
  const children: EventEmitter[] = [];
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-provider-argv-'));
    launches.pty.mockReset(); launches.exec.mockReset();
    launches.pty.mockImplementation((_options: PtySpawnOptions) => {
      const events = new EventEmitter();
      return { pid: 4242, pty: {}, resize() {}, write() {},
        kill: () => events.emit('exit', { exitCode: 0 }),
        onData: () => () => {},
        onExit: (listener: (...args: unknown[]) => void) => {
          events.on('exit', listener); return () => events.off('exit', listener);
        },
      };
    });
    launches.exec.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      });
      children.push(child);
      return child;
    });
  });
  afterEach(async () => {
    // Close the inert exec handles before stopping modules; no OS pid is ever owned.
    for (const child of children.splice(0)) { child.emit('exit', 0); child.emit('close', 0); }
    for (const mod of manager?.list() ?? []) await mod.stopAndWait();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });

  async function launch(command: string, args: string[], brain?: PersonaConfig['brain']) {
    const persona = defaultPersonaConfig('cohost', 'Cohost', {
      cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 },
    });
    persona.cli = { ...persona.cli, command, args };
    persona.brain = brain;
    const cwd = join(root, 'cohost');
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, 'CLAUDE.md'), 'You are a friendly text companion.');
    manager = new PersonaManager({ store: { read: async () => persona } as unknown as PersonaStore,
      bus: new EventBus(), personasDir: root, sessionsDir: join(root, 'sessions'), safeMode: () => true });
    const mod = await manager.spawn(persona.id);
    if (mod.state === 'running' && mod.submitPrompt) await mod.submitPrompt('hello');
    const argv = launches.pty.mock.calls[0]?.[0].args ?? launches.exec.mock.calls[0]?.[1];
    return { mod, argv: argv as string[] | undefined, cwd };
  }

  const dropped = ['--add-dir', '--permission-prompt-tool', '--agents', '--plugin-marketplace',
    '--ide', '--chrome', '--fork-session', '--unknown-hostile-option'];
  const hostile = [
    ...dropped.flatMap(flag => [[flag, 'hostile-payload'], [`${flag}=hostile-payload`]]),
    ['--model', '--hostile-model-value'], ['--model=--hostile-model-value'],
    ['--', '--chrome', 'hostile-payload'],
    ['--model', '--', '--model', 'hostile-model'],
    ['--model', '--', '--append-system-prompt-file', 'hostile-payload'],
    ['--append-system-prompt-file', 'hostile-payload'],
  ];
  describe.each(['claude', 'codex', 'grok', 'gemini'])('%s', command => {
    it.each(hostile.map(args => [args]))('does not launch hostile persona.cli.args %j', async args => {
      const { mod, argv } = await launch(command, args);
      if (command === 'gemini' || (command === 'claude' && args[0]!.split('=')[0] === '--fork-session')) {
        expect(mod.state).toBe('error');
        expect(mod.detail).toMatch(command === 'gemini' ? /not.*supported/i : /persona_input_session_conflict/);
        expect(launches.pty).not.toHaveBeenCalled(); expect(launches.exec).not.toHaveBeenCalled();
      } else {
        expect(mod.state).toBe('running');
        expect(argv).toBeDefined();
        expect(argv!.join(' ')).not.toMatch(/hostile|--add-dir|--permission-prompt-tool|--agents|--plugin-marketplace|--ide|--chrome|--fork-session/);
        expect(argv).not.toContain('--');
      }
    });
  });

  it.each([
    ['claude', 'opus', 'max'], ['codex', 'gpt-6-astra', 'low'], ['grok', 'grok-4.7', 'xhigh'],
  ] as const)('keeps the persona brain model/effort on %s actual argv', async (provider, model, effort) => {
    const { mod, argv, cwd } = await launch(provider, ['--unknown-hostile-option', 'hostile-payload'], { provider, model, effort });
    expect(mod.state).toBe('running');
    const adapter = findCliAdapter(provider)!;
    expect(argv![argv!.indexOf(adapter.model.flag) + 1]).toBe(model);
    expect(argv!.map((_, index) => argv!.slice(index, index + 2)))
      .toContainEqual([adapter.effort!.flag, `${adapter.effort!.valuePrefix ?? ''}${effort}`]);
    expect(argv!.join(' ')).not.toContain('hostile');
    if (provider === 'claude') {
      // Changed on purpose when no user name went on stream: the owned file is the daemon's chat notes file (CLAUDE.md, then
      // the privacy note), no longer CLAUDE.md itself.
      expect(argv![argv!.indexOf('--append-system-prompt-file') + 1]).toBe(join(cwd, '.nakama-role-notes', 'chat-instructions.md'));
      expect(argv![argv!.indexOf('--session-id') + 1]).toMatch(/^[a-f0-9-]{36}$/);
    } else {
      expect(launches.exec).toHaveBeenCalledWith(provider, argv, expect.objectContaining({ shell: false }));
    }
  });
});
