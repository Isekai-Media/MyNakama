/**
 * The warm-up's server wait: the pool sees its held conversation session's 429 retry
 * wait through the module. The module forwards the session's own `serverWait` while it holds one, and nothing else.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from './types.js';
import type { ServerWait } from '../cli/providers/conversation/refusal.js';

const fake = vi.hoisted(() => ({ wait: undefined as ServerWait | undefined, ptys: 0 }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => {
  fake.ptys++;
  return { pid: 303, pty: { cols: 120, rows: 30 }, onData: () => undefined, onExit: () => undefined, write: () => undefined, resize: () => undefined, kill: () => undefined };
} }));
vi.mock('../cli/providers/claude/index.js', async (original) => {
  const real = await original<typeof import('../cli/providers/claude/index.js')>();
  const conversation = { isolation: 'a double', createSession: () => ({ busy: false, pid: 404, start: async () => undefined, submit: async () => undefined,
    stop: () => undefined, stopAndWait: async () => undefined, get serverWait() { return fake.wait; } }) };
  return { ...real, claudeProvider: { ...real.claudeProvider, conversation } };
});
import { PersonaModule } from './module.js';

const dirs: string[] = [];
afterEach(async () => { fake.wait = undefined; fake.ptys = 0; for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function started(role?: string): Promise<PersonaModule> {
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-module-server-wait-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'claude', args: [], env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  const mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: cwd, ...(role ? { role } : {}) });
  await mod.start();
  return mod;
}

it('RED: a held session\'s 429 retry wait is the module\'s, read live, and gone when the session says so', async () => {
  const mod = await started('conversation');
  expect(mod.holdsSession).toBe(true);
  expect(mod.serverWait()).toBeUndefined();
  fake.wait = { attempt: 2, of: 5, since: 1, line: 'Codex is busy or out of usage right now: x' };
  expect(mod.serverWait()).toEqual(fake.wait);
  fake.wait = undefined;
  expect(mod.serverWait()).toBeUndefined();
});

it('a module in a terminal (no held session) has no wait to report', async () => {
  const mod = await started('chat');
  expect(fake.ptys).toBe(1);
  fake.wait = { attempt: 1, of: 5, since: 1, line: 'x' };
  expect(mod.serverWait()).toBeUndefined();
});
