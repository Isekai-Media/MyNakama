/**
 * The warm-up's server wait: a turn never gives up while its CLI is still inside its
 * servers' 429 retry wait. It outlasts one full retry wait past the last try the CLI showed (SERVER_RETRY_OUTLAST_MS),
 * and a turn that ends on such a wait says the plain server-busy line, never the reply timeout. A turn with no wait
 * in sight times out at its role's own reply wait, with the plain no-answer-yet line.
 * NOT LIVE PROOF (2026-12-02 night): the waits fed here stand for rows measured against a MOCK provider; a
 * real Codex 0.172.0 429 paints none, so live the outlast does not fire and the turn ends at its reply wait.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliPool, POOL_REPLY_TIMEOUT_ERROR, SERVER_RETRY_OUTLAST_MS, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';
import { noAnswerYetLine, serverBusyLine, type ServerWait } from '../cli/providers/conversation/refusal.js';
import { turnFailureCodes } from '../diagnostics/devEvents/voiceTurn.js';

const REPLY_WAIT_MS = 45_000;

/** A held conversation session's module: prompts arrive whole, and its session may be waiting on its servers. */
class SessionModule implements PoolModule {
  state = 'stopped'; bytesSeen = 0; readonly holdsSession = true; readonly conversationSession = true;
  prompts: string[] = [];
  wait: ServerWait | undefined;
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string) {}
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  write(): void { throw Error('never typed into'); }
  get submitPrompt() { return async (text: string) => { this.prompts.push(text); }; }
  serverWait(): ServerWait | undefined { return this.wait; }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  fire(text: string): void { for (const l of this.listeners) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
}

const persona = { id: 'tovar' } as unknown as PersonaConfig;
let pool: CliPool | undefined;
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { pool?.stopAll(); pool = undefined; vi.useRealTimers(); });

async function opened(who: PersonaConfig = persona) {
  const modules: SessionModule[] = [];
  pool = new CliPool({ bus: new EventBus(), sessionsDir: '/tmp/sessions', personasDir: '/tmp/personas', activePersona: () => who,
    createModule: (p) => { const m = new SessionModule(p.id); modules.push(m); return m; } });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: REPLY_WAIT_MS });
  let ended: Awaited<ReturnType<CliPool['submit']>> | undefined;
  void pool.submit('conversation', { full: 'the warm-up' }).then((r) => { ended = r; });
  await vi.advanceTimersByTimeAsync(10);
  const mod = modules[0]!;
  expect(mod.prompts).toHaveLength(1);
  const waitOn = (attempt: number, extra: Partial<ServerWait> = {}) => { mod.wait = { attempt, of: 5, since: Date.now(), line: serverBusyLine('Codex'), ...extra }; };
  return { mod, waitOn, ended: () => ended };
}

describe('a turn outlasts its CLI\'s 429 retry wait', () => {
  it('the budget is one full retry wait, longer than the longest seen (51 s) and than the reply wait', () => {
    expect(SERVER_RETRY_OUTLAST_MS).toBeGreaterThan(51_000);
    expect(SERVER_RETRY_OUTLAST_MS).toBeGreaterThan(REPLY_WAIT_MS);
  });

  it('with no wait in sight, the turn times out at the reply wait, as before', async () => {
    const t = await opened();
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS);
    expect(t.ended()).toMatchObject({ ok: false, error: expect.stringContaining(POOL_REPLY_TIMEOUT_ERROR) });
  });

  it('RED: a retry shown just before the reply wait ends keeps the turn open past it, and the answer is taken', async () => {
    const t = await opened();
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS - 1_000);
    t.waitOn(1); // Codex: "Server is busy, reconnecting 1/5", its next try ~44 s away
    await vi.advanceTimersByTimeAsync(44_000);
    expect(t.ended()).toBeUndefined();
    t.mod.fire('Hello, I am awake.');
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ended()).toMatchObject({ ok: true, reply: 'Hello, I am awake.' });
  });

  it('RED: each new try renews the wait; the turn ends one full wait after the last try shown, in the busy line', async () => {
    const t = await opened();
    t.waitOn(1);
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS);
    expect(t.ended()).toBeUndefined();
    t.waitOn(2);
    await vi.advanceTimersByTimeAsync(SERVER_RETRY_OUTLAST_MS - 1_000);
    expect(t.ended()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.ended()).toMatchObject({ ok: false, error: serverBusyLine('Codex') });
  });

  it('RED: the CLI giving up ends the turn at once (once past the reply wait), in the busy line', async () => {
    const t = await opened();
    t.waitOn(1);
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS + 1_000);
    expect(t.ended()).toBeUndefined();
    t.waitOn(5, { gaveUp: true });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(t.ended()).toMatchObject({ ok: false, error: serverBusyLine('Codex') });
  });

  it('RED: a wait that ran out before the reply wait ended still names the cause: the busy line, not the timeout', async () => {
    const t = await opened();
    t.waitOn(1, { since: Date.now() - SERVER_RETRY_OUTLAST_MS });
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS);
    expect(t.ended()).toMatchObject({ ok: false, error: serverBusyLine('Codex') });
  });
});

/**
 * The honest timeout line. The busy rows `serverWait` reads were
 * measured against a MOCK provider; a real Codex 0.172.0 429 paints nothing on screen, so live the turn usually
 * ends here, at its reply wait, with no wait in sight. It names its CLI and the likely cause, and the dev events
 * still read it as the pool's reply timeout.
 */
describe('a turn that gets no answer in its wait says so plainly', () => {
  const codex = { id: 'tovar', cli: { command: 'codex', args: ['-m', 'gpt-6.1-sol'] } } as unknown as PersonaConfig;

  it('RED: a Codex turn: "Codex has not answered yet; it may be busy on its servers, try again in a few minutes."', async () => {
    const t = await opened(codex);
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS);
    expect(t.ended()).toMatchObject({ ok: false, error: noAnswerYetLine('Codex') });
  });

  it('RED: a CLI Nakama does not name is "The CLI"', async () => {
    const t = await opened();
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS);
    expect(t.ended()).toMatchObject({ ok: false, error: noAnswerYetLine('The CLI') });
  });

  it('the dev events still name it the pool\'s reply timeout', async () => {
    const t = await opened(codex);
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS);
    const error = (t.ended() as { error?: string }).error;
    expect(error).toContain(POOL_REPLY_TIMEOUT_ERROR);
    expect(turnFailureCodes(error)).toEqual(['POOL_REPLY_TIMEOUT', 'TURN_FAILED']);
  });
});
