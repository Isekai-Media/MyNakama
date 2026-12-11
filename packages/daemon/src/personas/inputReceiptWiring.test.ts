import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import { defaultPersonaConfig } from './defaults.js';
import { ClaudeInputReceipt } from '../cli/pty/inputReceipt.js';

const spawns = vi.hoisted(() => vi.fn());
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: spawns }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/providers/registry.js', async original => ({ ...(await original<typeof import('../cli/providers/registry.js')>()), prepareLaunch: async () => ({ locked: true }) }));
import { PersonaModule } from './module.js';

let root: string;
let mod: PersonaModule;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-session-wiring-'));
  spawns.mockReset().mockImplementation(() => {
    let exit = (_: { exitCode: number }) => {};
    return { pid: 123, pty: { cols: 120 }, write() {}, resize() {},
      onData() {}, onExit(fn: typeof exit) { exit = fn; }, kill() { exit({ exitCode: 0 }); } };
  });
});
afterEach(async () => {
  await mod?.stopAndWait();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
function fixture(args: string[] = [], command = 'claude') {
  const persona = defaultPersonaConfig('host', 'Host', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  persona.cli = { ...persona.cli, command, args, env: { CLAUDE_CONFIG_DIR: join(root, 'config') } };
  mod = new PersonaModule({ persona, bus: new EventBus(), cwd: join(root, 'working'), sessionsDir: join(root, 'logs') });
  return mod;
}

it('binds the real observation reader to the exact spawned UUID, cwd and child config root', async () => {
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, 'wrong-parent-config'));
  await fixture(['--model', 'sonnet', '--', 'literal']).start();
  const call = spawns.mock.calls[0]![0];
  const index = call.args.indexOf('--session-id');
  expect(index).toBeGreaterThanOrEqual(0);
  expect(index).toBe(0);
  expect(call.args).not.toContain('--');
  expect(call.args).not.toContain('literal');
  const id = call.args[index + 1];
  expect(id).toMatch(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
  const receipt = mod.observeInput().receipt;
  expect(receipt).toBeInstanceOf(ClaudeInputReceipt);
  const file = (receipt as ClaudeInputReceipt).file;
  expect(file).toContain(join(root, 'config', 'projects'));
  expect(file).toContain(id);
  await mkdir(dirname(file), { recursive: true });
  const start = await receipt!.checkpoint();
  const text = 'whole voice\nsecurity rule';
  await appendFile(file, JSON.stringify({ sessionId: id, cwd: call.cwd, type: 'user', message: { content: text } }) + '\n');
  expect(await receipt!.verify(start, text)).toBe('match');
  await mod.restart();
  const next = spawns.mock.calls[1]![0];
  expect(next.args[next.args.indexOf('--session-id') + 1]).not.toBe(id);
  expect(mod.observeInput().receipt).not.toBe(receipt);
  await mod.stopAndWait();
  expect(mod.observeInput().receipt).toBeUndefined();
});

it.each(['--resume', '--resume=old', '-r', '--continue', '-c', '--session-id', '--session-id=old',
  '--fork-session', '--no-session-persistence', '--resume-session-at', '--from-pr', '--teleport'])
('refuses conflicting session/persistence option %s before native spawn', async flag => {
  await fixture([flag]).start();
  expect(mod.state).toBe('error');
  expect(mod.detail).toContain('persona_input_session_conflict');
  expect(spawns).not.toHaveBeenCalled();
  expect(mod.observeInput().receipt).toBeUndefined();
});

it('does not attach a Claude reader to an unmanaged terminal', async () => {
  await fixture([], 'custom-cli').start();
  expect(mod.state).toBe('running');
  expect(spawns.mock.calls[0]![0].args).not.toContain('--session-id');
  expect(mod.observeInput().receipt).toBeUndefined();
});

it('clears the previous reader when a subsequent spawn fails', async () => {
  await fixture().start();
  expect(mod.observeInput().receipt).toBeDefined();
  await mod.stopAndWait();
  mod.updateConfig({ ...mod.persona, cli: { ...mod.persona.cli, args: ['--continue'] } });
  await mod.start();
  expect(mod.state).toBe('error');
  expect(mod.observeInput().receipt).toBeUndefined();
});
