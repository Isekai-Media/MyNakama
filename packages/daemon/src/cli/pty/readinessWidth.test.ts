import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliReadiness, screenText } from './readiness.js';

const terminal = vi.hoisted(() => ({ cols: 0, data: (_chunk: string) => {}, failResize: false }));
vi.mock('node-pty', () => ({ spawn: (_command: string, _args: string[], options: { cols: number }) => {
  terminal.cols = options.cols;
  return {
    pid: 42,
    get cols() { return terminal.cols; },
    resize(cols: number) { if (terminal.failResize) throw new Error('resize failed'); terminal.cols = cols; },
    onData(listener: typeof terminal.data) { terminal.data = listener; },
    onExit() {}, write() {}, kill() {},
  };
} }));
vi.mock('../resolve.js', () => ({ resolveSpawn: async () => ({ command: 'mock', args: [] }) }));
vi.mock('../providers/registry.js', async (original) => ({
  ...(await original<typeof import('../providers/registry.js')>()),
  prepareLaunch: async () => ({ locked: true }),
  hardenCliArgs: () => ({ args: [], notes: [] }),
}));
vi.mock('../../personas/lifecycle.js', () => ({ PersonaLifecycle: class {
  record() {} openTranscript() {} closeTranscript() {} appendTranscript() {}
} }));

import { PersonaModule } from '../../personas/module.js';
import { defaultPersonaConfig } from '../../personas/defaults.js';
import { EventBus } from '../../core/eventBus.js';

const rule = (cols: number) => '\u2500'.repeat(cols);
const box = (cols: number, input = '') => `${rule(cols)}\x1b[m> ${input}\r\n${rule(cols)}`;
let mod: PersonaModule | undefined;
// The module writes its role notes into its cwd (`.nakama-role-notes/`): a temp folder of its own, never the repo.
let dir: string | undefined;
afterEach(async () => {
  mod?.stop(); terminal.failResize = false;
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  dir = undefined;
});

describe('readiness uses terminal columns', () => {
  it.each([80, 137])('recognizes a full-width row at %i columns', (cols) => {
    expect(cliReadiness(box(cols), cols)).toEqual({ state: 'ready' });
    expect(cliReadiness(box(cols - 1), cols).state).not.toBe('ready');
    expect(cliReadiness(box(cols + 1), cols).state).not.toBe('ready');
  });

  it('keeps explicit row breaks, prefixes and held input distinct', () => {
    const cols = 80;
    const explicit = `${rule(cols)}\r\n> \r\n${rule(cols)}`;
    expect(screenText(explicit, cols)).toBe(explicit.replaceAll('\r', ''));
    expect(cliReadiness(`viewer ${box(cols)}`, cols).state).not.toBe('ready');
    expect(cliReadiness(` ${box(cols)}`, cols).state).not.toBe('ready');
    expect(cliReadiness(box(cols, 'unsent viewer data'), cols)).toMatchObject({ reason: 'persona_input_held' });
  });

  it('reads the actual PTY size for readiness and fresh-turn settlement after resize', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-readiness-width-'));
    mod = new PersonaModule({ persona: defaultPersonaConfig('width', 'Width', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } }), cwd: dir, sessionsDir: dir, bus: new EventBus() });
    await mod.start();
    mod.resize(80, 40);
    mod.markChatInput();
    terminal.data('\x1b[2J' + box(80));
    expect(mod.readiness.state).toBe('ready');
    expect(mod.chatInputPending).toBe(false);
    mod.resize(137, 40);
    mod.markChatInput();
    terminal.data('\x1b[2J' + box(80));
    expect(mod.readiness.state).not.toBe('ready');
    expect(mod.chatInputPending).toBe(true);
    terminal.data('\x1b[2J' + box(137));
    expect(mod.readiness.state).toBe('ready');
    expect(mod.chatInputPending).toBe(false);
    terminal.failResize = true;
    mod.resize(80, 40);
    mod.markChatInput();
    terminal.data('\x1b[2J' + box(137));
    expect(mod.readiness.state).toBe('ready');
    expect(mod.chatInputPending).toBe(false);
  });
});
