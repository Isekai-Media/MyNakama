import { expect, it, vi } from 'vitest';
import { CliCanary } from './canary.js';
import { EventBus } from '../core/eventBus.js';
import { ChatDispatcher } from '../stream/chat/dispatcher.js';
import type { FunctionCheckOutcome } from './functionCheck.js';

/** The check is the function (the CLI answers through the guard), never the version number. */
function fixture(proven?: string) {
  let proof = proven;
  const bus = new EventBus(), event = vi.fn(); bus.subscribe(event);
  const proveCli = vi.fn(async (_command: string, next: string) => { proof = next; });
  const revokeCliProof = vi.fn(async () => { proof = undefined; });
  const settings = { get: () => ({ cliProofs: proof ? { codex: proof } : {} }), proveCli, revokeCliProof };
  const read = vi.fn(async () => 'codex-cli 0.167.0' as string | null);
  const answer = vi.fn(async (): Promise<FunctionCheckOutcome> => ({ ok: true, reply: 'ready' }));
  const canary = new CliCanary(settings as never, bus, read, answer);
  /** A daemon restart: a new canary over the same saved settings, with nothing in memory. */
  const restarted = () => new CliCanary(settings as never, new EventBus(), read, answer);
  const mod = { id: 'host', state: 'running', cliSession: { id: 'one', command: 'codex', version: 'codex-cli 0.167.0' },
    persona: { cli: { command: 'codex', args: [] } }, readiness: { state: 'ready' }, chatInputPending: false };
  const run = (prepare?: () => Promise<unknown>) => canary.checkFunction({ command: 'codex', args: ['-m', 'gpt-6-astra'] }, prepare);
  return { canary, mod, read, answer, proveCli, revokeCliProof, restarted, event, run, bus };
}

it('a version change alone never pauses replies: a CLI proven on an older version is not held', () => {
  const f = fixture('codex-cli 0.153.2');
  expect(f.canary.status(f.mod as never)).toMatchObject({ held: false, version: 'codex-cli 0.167.0', result: 'untested' });
});

it('a CLI that has never answered is held, and one passing check resumes replies', async () => {
  const f = fixture();
  expect(f.canary.status(f.mod as never).held).toBe(true);
  expect(await f.run()).toMatchObject({ held: false, result: 'passed', version: 'codex-cli 0.167.0' });
  expect(f.answer).toHaveBeenCalledWith('codex', ['-m', 'gpt-6-astra']);
  expect(f.proveCli).toHaveBeenCalledOnce();
  expect(f.canary.status(f.mod as never).held).toBe(false);
  // The check talks to the CLI directly: no chat line, no viewer, nothing on the bus.
  expect(f.event).not.toHaveBeenCalled();
});

it('works with the persona stopped: the status is the CLI\'s, not a session\'s', async () => {
  const f = fixture();
  expect(f.canary.status(null, 'codex').held).toBe(true);
  await f.run();
  expect(f.canary.status(null, 'codex')).toMatchObject({ held: false, result: 'passed', brain: 'Codex CLI' });
});

it('a CLI that rejects a guard flag fails the check with its own message, and holds replies', async () => {
  const f = fixture('codex-cli 0.153.2');
  f.answer.mockResolvedValue({ ok: false, reason: "Codex said: error: unexpected argument '--ignore-rules' found" });
  const status = await f.run();
  expect(status).toMatchObject({ held: true, result: 'failed' });
  expect(status.detail).toContain("unexpected argument '--ignore-rules' found");
  expect(f.proveCli).not.toHaveBeenCalled();
  expect(f.canary.status(f.mod as never).held).toBe(true);
  // The next passing check clears it.
  f.answer.mockResolvedValue({ ok: true, reply: 'ready' });
  expect(await f.run()).toMatchObject({ held: false, result: 'passed' });
});

it('passes when the CLI answers even though its version cannot be read', async () => {
  const f = fixture(); f.read.mockResolvedValue(null);
  expect(await f.run()).toMatchObject({ held: false, result: 'passed', version: null });
});

it('re-detects before it checks, reads "running" meanwhile and refuses an overlapping check', async () => {
  const f = fixture(); let finish!: () => void;
  const prepare = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const pending = f.run(prepare);
  expect(f.canary.status(f.mod as never)).toMatchObject({ held: true, result: 'running' });
  await expect(f.run()).rejects.toThrow('already running');
  expect(f.answer).not.toHaveBeenCalled();
  finish(); await pending;
  expect(prepare).toHaveBeenCalledOnce();
  expect(f.answer).toHaveBeenCalledOnce();
});

it('the real chat dispatcher moves from cli_unproven to its independent terminal safety hold', async () => {
  const f = fixture();
  const recordChatLifecycle = vi.fn();
  const mod = Object.assign(f.mod, { recordChatLifecycle });
  Object.assign(mod.persona, { id: 'host' });
  mod.readiness.state = 'blocked';
  Object.assign(mod.readiness, { reason: 'workspace_trust', detail: 'Resolve trust in the terminal.' });
  const dispatcher = new ChatDispatcher({ bus: f.bus, canary: f.canary,
    manager: { list: () => [mod] } as never, viewers: {} as never, sb: {} as never });
  const send = async (id: string) => {
    f.bus.publish({ type: 'chat.message', chat: { id, ts: 0, platform: 'twitch', username: 'viewer', displayName: 'viewer', message: 'hello', test: true } });
    await Promise.resolve(); await Promise.resolve();
  };
  await send('before');
  expect(dispatcher.recent()).toContainEqual(expect.objectContaining({ chatId: 'before', reason: 'cli_unproven' }));
  await f.run();
  await send('after');
  expect(dispatcher.recent()).toContainEqual(expect.objectContaining({ chatId: 'after', reason: 'not_ready' }));
  expect(dispatcher.recent()).not.toContainEqual(expect.objectContaining({ chatId: 'after', reason: 'cli_unproven' }));
});

it('a failed check survives a daemon restart: an older pass can never read as not held', async () => {
  const f = fixture();
  expect(await f.run()).toMatchObject({ held: false, result: 'passed' });
  expect(f.restarted().status(null, 'codex').held).toBe(false);
  f.answer.mockResolvedValue({ ok: false, reason: "Codex CLI said: error: unexpected argument '--ignore-rules' found" });
  expect(await f.run()).toMatchObject({ held: true, result: 'failed' });
  // Nothing in memory after a restart: the hold must come from what was saved.
  const after = f.restarted().status(null, 'codex');
  expect(after).toMatchObject({ held: true, result: 'untested', provenVersion: null });
  // Held and untested is exactly the state in which a persona start runs its automatic check again.
  f.answer.mockResolvedValue({ ok: true, reply: 'ready' });
  expect(await f.restarted().checkFunction({ command: 'codex', args: [] })).toMatchObject({ held: false, result: 'passed' });
});

it('a check interrupted by a daemon exit leaves the CLI held after the restart', async () => {
  const f = fixture('codex-cli 0.153.2');
  f.answer.mockImplementation(() => new Promise(() => { /* the daemon dies mid-check */ }));
  void f.run();
  await vi.waitFor(() => expect(f.answer).toHaveBeenCalled());
  expect(f.restarted().status(null, 'codex')).toMatchObject({ held: true, provenVersion: null });
});

it('a check that cannot withdraw the old proof does not run and fails', async () => {
  const f = fixture('codex-cli 0.153.2');
  f.revokeCliProof.mockRejectedValue(Error('disk unavailable'));
  expect(await f.run()).toMatchObject({ held: true, result: 'failed', detail: expect.stringContaining('disk unavailable') });
  expect(f.answer).not.toHaveBeenCalled();
});
