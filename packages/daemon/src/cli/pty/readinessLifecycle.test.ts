import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const terminal = vi.hoisted(() => ({
  data: (_chunk: string) => {},
  exit: (_event: { exitCode: number }) => {},
  write: vi.fn(),
}));
vi.mock('./client.js', () => ({
  spawnPtyProcess: () => ({
    pid: 4242,
    write: terminal.write,
    resize() {},
    kill() { terminal.exit({ exitCode: 0 }); },
    onData(listener: typeof terminal.data) { terminal.data = listener; return () => {}; },
    onExit(listener: typeof terminal.exit) { terminal.exit = listener; return () => {}; },
  }),
}));
vi.mock('../resolve.js', () => ({
  resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }),
}));
vi.mock('../providers/registry.js', async (original) => ({
  ...(await original<typeof import('../providers/registry.js')>()),
  prepareLaunch: async () => ({ locked: true }),
  hardenCliArgs: (_command: string, args: string[]) => ({ args, notes: [] }),
}));

import { PersonaModule } from '../../personas/module.js';
import { defaultPersonaConfig } from '../../personas/defaults.js';
import { EventBus } from '../../core/eventBus.js';
import { READINESS_POLL_MS, WORKSPACE_TRUST_GUIDANCE } from './readiness.js';

let root: string | undefined;
let mod: PersonaModule | undefined;
afterEach(async () => {
  mod?.stop();
  vi.useRealTimers();
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

it('polls delayed output, publishes trust guidance once, recovers, and disposes its poll on stop', async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-readiness-poll-'));
  const bus = new EventBus();
  const details: Array<string | undefined> = [];
  bus.subscribe((event) => { if (event.type === 'persona.state') details.push(event.detail); });
  mod = new PersonaModule({
    persona: defaultPersonaConfig('cohost', 'Cohost', {
      cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 },
    }),
    cwd: root,
    sessionsDir: join(root, 'sessions'),
    bus,
  });
  vi.useFakeTimers();
  await mod.start();
  expect(mod.readiness.state).toBe('starting');
  terminal.data('Accessing\x1b[1Cworkspace:\n❯ No, exit');
  await vi.advanceTimersByTimeAsync(READINESS_POLL_MS * 3);
  expect(details.filter((detail) => detail?.includes(WORKSPACE_TRUST_GUIDANCE))).toHaveLength(1);
  expect(mod.state).toBe('running');
  expect(mod.detail).toContain(root);
  expect(mod.recentLifecycle().find((entry) => entry.detail?.reason === 'workspace_trust')?.message).toContain(root);
  expect(mod.recentLifecycle().some((entry) => entry.detail?.reason === 'workspace_trust')).toBe(true);
  expect(terminal.write).not.toHaveBeenCalled();
  terminal.data('\x1b[2J────────\n❯ \n────────');
  await vi.advanceTimersByTimeAsync(READINESS_POLL_MS);
  expect(mod.readiness.state).toBe('ready');
  expect(mod.detail).toBeUndefined();
  mod.stop();
  expect(mod.readiness.state).toBe('starting');
  // Transcript stream closure can leave a queued Node tick, distinct from the poll.
  await vi.advanceTimersByTimeAsync(READINESS_POLL_MS);
  expect(vi.getTimerCount()).toBe(0);
});
