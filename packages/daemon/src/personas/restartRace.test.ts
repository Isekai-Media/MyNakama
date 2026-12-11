import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Live Windows: the PTY exit event lands ~230 ms after kill() (measured live). */
const EXIT_AFTER_KILL_MS = 230;

const pty = vi.hoisted(() => ({ spawns: 0, exitDelayMs: 0, nextPid: 100 }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => {
  pty.spawns += 1;
  let exit: (event: { exitCode: number }) => void = () => {};
  return {
    pid: pty.nextPid++, pty: { cols: 120 }, resize() {}, write() {},
    kill: () => { setTimeout(() => exit({ exitCode: 1 }), pty.exitDelayMs); },
    onData(listener: (chunk: string) => void) { listener('\n────────\n❯ \n────────\n'); return () => {}; },
    onExit(listener: typeof exit) { exit = listener; return () => {}; },
  };
} }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/providers/registry.js', async (original) => ({ ...(await original<typeof import('../cli/providers/registry.js')>()), prepareLaunch: async () => ({ locked: true }), hardenCliArgs: (_: string, args: string[]) => ({ args, notes: [] }) }));
import { PersonaModule } from './module.js';
import { defaultPersonaConfig } from './defaults.js';
import { EventBus } from '../core/eventBus.js';

let root: string;
let mod: PersonaModule;
const stopProcessTree = vi.fn();
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-restart-race-'));
  Object.assign(pty, { spawns: 0, exitDelayMs: EXIT_AFTER_KILL_MS, nextPid: 100 });
  stopProcessTree.mockClear();
  mod = new PersonaModule({ stopProcessTree, bus: new EventBus(), cwd: root, sessionsDir: join(root, 'sessions'),
    persona: defaultPersonaConfig('host', 'Host', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } }) });
  await mod.start();
});
afterEach(async () => {
  pty.exitDelayMs = 0;
  await mod.stopAndWait();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

it('respawns when the old PTY exit arrives after stop (the Windows restart race)', async () => {
  const oldPid = mod.pid;
  await mod.restart();
  expect(stopProcessTree).toHaveBeenCalledWith(oldPid);
  expect(pty.spawns).toBe(2);
  expect(mod.state).toBe('running');
  expect(mod.pid).not.toBe(oldPid);
  // The late exit belongs to the old session and must not stop the new one.
  await new Promise((r) => setTimeout(r, EXIT_AFTER_KILL_MS + 50));
  expect(mod.state).toBe('running');
  expect(mod.pid).not.toBe(oldPid);
});

it('still respawns when the exit is immediate', async () => {
  pty.exitDelayMs = 0;
  await mod.restart();
  expect(pty.spawns).toBe(2);
  expect(mod.state).toBe('running');
});

it('reports the launched brain while a command edit is still waiting for restart', () => {
  mod.updateConfig({ ...mod.persona, cli: { ...mod.persona.cli, command: 'codex' } });
  expect(mod.runtimeBrain).toMatchObject({ command: 'claude', label: 'Claude', transport: 'pty' });
});

it('restart from a stopped module simply starts', async () => {
  await mod.stopAndWait();
  await mod.restart();
  expect(pty.spawns).toBe(2);
  expect(mod.state).toBe('running');
});

it('refuses to claim a restart when the old process never exits', async () => {
  vi.useFakeTimers();
  try {
    pty.exitDelayMs = 60_000;
    const pending = expect(mod.restart()).rejects.toThrow('persona_restart_exit_timeout');
    await vi.advanceTimersByTimeAsync(3_000);
    await pending;
    expect(pty.spawns).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mod.state).toBe('stopped');
  } finally { vi.useRealTimers(); }
});
