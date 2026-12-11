/** A pool role can run on its own model tier: its launch is the persona's, shifted by the role. */
import { expect, it, vi } from 'vitest';
import { CliPool } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import { withTier } from '../cli/tiers.js';

it.each([
  { command: 'claude', flag: '--model', model: 'opus', small: 'haiku' },
  { command: 'codex', flag: '-m', model: 'gpt-6-astra', small: 'gpt-5.6-luna' },
  { command: 'C:\\tools\\codex.exe', flag: '-m', model: 'gpt-6-astra', small: 'gpt-5.6-luna' },
])('the analyst uses its small tier on $command while conversation keeps the chosen model', ({ command, flag, model, small }) => {
  const created: Array<{ id: string; args: string[] }> = [];
  const persona = { id: 'p', cli: { command, args: [flag, model], cwd: null, env: {} } } as never;
  const pool = new CliPool({
    bus: new EventBus(), sessionsDir: '.', personasDir: '.', activePersona: () => persona,
    createModule: (p) => { created.push({ id: p.id, args: [...p.cli.args] }); return { id: p.id, state: 'running', stop: vi.fn() } as never; },
  });
  pool.registerRole({ role: 'analyst', label: 'Memory analyst', replyWaitMs: 1000, launch: (p) => ({ ...p, cli: withTier(p.cli, 'small') }) });
  pool.registerRole({ role: 'conversation', label: 'Conversation', replyWaitMs: 1000 });
  pool.warm('analyst');
  pool.warm('conversation');
  expect(created).toEqual([
    { id: 'p.analyst', args: [flag, small] },
    { id: 'p.conversation', args: [flag, model] },
  ]);
  pool.stopAll();
});
