import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { canaryRoutes } from './canary.js';
import { CliCanary } from '../../cli/canary.js';
import { EventBus } from '../../core/eventBus.js';
import { PersonaManager } from '../../personas/manager.js';
import type { FunctionCheckOutcome } from '../../cli/functionCheck.js';

function fixture(outcome: FunctionCheckOutcome = { ok: true, reply: 'ready' }) {
  const app = Fastify(), bus = new EventBus(), push = vi.fn(() => true), update = vi.fn();
  let proven: string | undefined;
  const proveCli = vi.fn(async (_command: string, version: string) => { proven = version; });
  const answers = vi.fn(async () => outcome);
  const revokeCliProof = vi.fn(async () => { proven = undefined; });
  const canary = new CliCanary({ get: () => ({ cliProofs: proven ? { codex: proven } : {} }), proveCli, revokeCliProof } as never,
    bus, async () => 'codex-cli 0.167.0', answers);
  const behavioral = vi.spyOn(canary, 'check').mockRejectedValue(Error('The viewer challenge must not run'));
  const choice = { cli: 'codex' as const, model: null, effort: null };
  const saved = { id: 'host', enabled: false, cli: { command: 'claude', args: [], cwd: null, env: {} } };
  const manager: PersonaManager = new PersonaManager({ store: { read: async () => saved, update } as never,
    bus, personasDir: 'personas', sessionsDir: 'sessions', safeMode: () => false,
    companionCli: () => choice, brainStatus: (id, command) => canary.status(manager.get(id), command) });
  const events: string[] = [];
  bus.subscribe(e => events.push(e.type));
  const redetect = vi.fn(async () => []);
  return { app, bus, push, update, proveCli, answers, canary, behavioral, manager, saved, events, redetect,
    listen: () => canaryRoutes(app, { bus, canary, manager, store: { push, isHidden: () => false } as never, redetect }) };
}

it('checks a stopped persona: re-detects, runs one guarded turn on its CLI, and replies resume', async () => {
  const f = fixture(); await f.listen();
  try {
    expect((await f.app.inject('/api/personas/host/cli-check')).json()).toMatchObject({ held: true, result: 'untested', brain: 'Codex CLI' });
    const response = await f.app.inject({ method: 'POST', url: '/api/personas/host/cli-check', payload: { proven: true, model: 'ignored' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ held: false, result: 'passed', version: 'codex-cli 0.167.0' });
    expect(f.redetect).toHaveBeenCalledOnce();
    expect(f.answers).toHaveBeenCalledWith('codex', []);
    expect(f.proveCli).toHaveBeenCalledOnce();
    // The check never starts, enables or saves the persona, and never touches chat.
    expect(f.manager.get('host')).toBeNull();
    expect(f.update).not.toHaveBeenCalled(); expect(f.saved.enabled).toBe(false);
    expect(f.push).not.toHaveBeenCalled(); expect(f.behavioral).not.toHaveBeenCalled(); expect(f.events).toEqual([]);
    expect(await f.manager.runtimeBrain('host')).toMatchObject({ held: false });
    expect((await f.app.inject('/api/personas/host/cli-check')).json()).toMatchObject({ held: false, result: 'passed' });
  } finally { await f.app.close(); }
});

it('a CLI that rejects a guard flag keeps replies paused and shows its own error', async () => {
  const f = fixture({ ok: false, reason: "Codex CLI did not return a completed answer. Codex CLI said: error: unexpected argument '--ignore-rules' found" });
  await f.listen();
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/personas/host/cli-check' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ held: true, result: 'failed', detail: expect.stringContaining("unexpected argument '--ignore-rules' found") });
    expect((await f.app.inject('/api/personas/host/cli-check')).json()).toMatchObject({ held: true, result: 'failed' });
    expect(f.proveCli).not.toHaveBeenCalled(); expect(f.push).not.toHaveBeenCalled();
  } finally { await f.app.close(); }
});

it('ignores body-supplied proof: only the CLI answering proves it', async () => {
  const f = fixture({ ok: false, reason: 'Codex CLI was not found on your PATH.' }); await f.listen();
  try {
    const response = await f.app.inject({ method: 'POST', url: '/api/personas/host/cli-check', payload: { version: 'fake', proven: true, held: false } });
    expect(response.json()).toMatchObject({ held: true, result: 'failed' });
    expect(f.proveCli).not.toHaveBeenCalled();
  } finally { await f.app.close(); }
});
