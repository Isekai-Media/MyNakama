/**
 * The rollover. A soak ran 291 turns
 * into ONE Codex thread: the input it was handed grew from 6.6k to 143.6k tokens and the turn time with it. And the one
 * turn abandoned at the 45 s reply wait was never ended, so six later turns were refused not_ready.
 *
 * The pool now:
 *  - rolls a held session over to a fresh one once its thread passes ROLLOVER_INPUT_TOKENS, read from the session's own
 *    record. Only between turns, never while a turn is open or queued, and never while the companion is speaking;
 *  - carries the last turns VERBATIM into the fresh session's first turn (carryOver.ts), with the full rules, and tells
 *    the briefer the session is new (`onSpawn`), so the persona brief and the memory load go again as at any start;
 *  - ends a turn abandoned at its reply wait (`abandonTurn`), or recycles the session when it cannot, so the next turn
 *    is answered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliPool, POOL_NOT_READY_PREFIX, ROLLOVER_INPUT_TOKENS, ROLLOVER_SPEECH_GRACE_MS, type PoolModule, type TurnResult } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';
import { SPOKEN_UTTERANCE_TOPIC } from '../voice/utterance.js';

const REPLY_WAIT_MS = 45_000;

/** A held conversation session's module, as the pool sees it: one line at a time, busy until its answer. */
class HeldModule implements PoolModule {
  state = 'stopped'; bytesSeen = 0; readonly holdsSession = true; readonly conversationSession = true;
  prompts: string[] = [];
  busy = false;
  contextTokens: number | undefined;
  renewals = 0;
  abandons = 0;
  /** What `abandonTurn` answers: the turn ended (true), or the CLI did not end it (false). */
  abandonEnds = true;
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string) {}
  get readiness() { return this.busy ? { state: 'starting' as const, reason: 'not_ready' as const, detail: 'Codex is answering' } : { state: 'ready' as const }; }
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  write(): void { throw Error('never typed into'); }
  get submitPrompt() { return async (text: string) => { this.prompts.push(text); this.busy = true; }; }
  async abandonTurn(): Promise<boolean> { this.abandons++; if (this.abandonEnds) this.busy = false; return this.abandonEnds; }
  async renew(): Promise<void> { this.renewals++; this.busy = false; this.contextTokens = undefined; }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  /** The session answers its open turn, its thread now `tokens` long. */
  answer(text: string, tokens?: number): void {
    this.busy = false;
    if (tokens !== undefined) this.contextTokens = tokens;
    for (const l of this.listeners) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock);
  }
}

const persona = { id: 'tovar' } as unknown as PersonaConfig;
let pool: CliPool | undefined;
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { pool?.stopAll(); pool = undefined; vi.useRealTimers(); });

function opened() {
  const bus = new EventBus();
  const spawns: string[] = [];
  let mod: HeldModule | undefined;
  pool = new CliPool({ bus, sessionsDir: '/tmp/sessions', personasDir: '/tmp/personas', activePersona: () => persona,
    onSpawn: (role) => spawns.push(role),
    createModule: (p) => (mod = new HeldModule(p.id)) });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: REPLY_WAIT_MS });
  const p = pool;
  /** One turn: sent, then answered with the thread at `tokens`. */
  const turn = async (n: number, tokens: number, answer = `answer ${n}`): Promise<TurnResult> => {
    const result = p.submit('conversation', { full: `FULL ${n}`, brief: `BRIEF ${n}` });
    await vi.advanceTimersByTimeAsync(10);
    mod!.answer(answer, tokens);
    return result;
  };
  const speak = (text: string) => bus.publish({ type: SPOKEN_UTTERANCE_TOPIC, personaId: 'tovar', replyId: 'say-1', phraseIndex: 0, text, startedAt: Date.now(), source: 'conversation' });
  return { turn, speak, spawns, mod: () => mod!, pool: p };
}

describe('the held session rolls over at its token budget, between turns', () => {
  it('the budget sits in the soak\'s first quarter: past the start, far under its 143.6k', () => {
    expect(ROLLOVER_INPUT_TOKENS).toBeGreaterThan(27_600);
    expect(ROLLOVER_INPUT_TOKENS).toBeLessThan(60_800);
  });

  it('under the budget nothing rolls', async () => {
    const t = opened();
    for (let n = 1; n <= 5; n++) await t.turn(n, ROLLOVER_INPUT_TOKENS - 1);
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS * 4);
    expect(t.mod().renewals).toBe(0);
  });

  it('RED: past the budget it rolls once, and the next turn carries the last turns, in order, then the full rules', async () => {
    const t = opened();
    await t.turn(1, 9_000);
    await t.turn(2, 20_000);
    expect(t.spawns).toEqual(['conversation']);
    await t.turn(3, ROLLOVER_INPUT_TOKENS + 5);
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS + 10);
    expect(t.mod().renewals).toBe(1);
    // The briefer is told, as at any start: the persona brief and the memory load go again with the next turn.
    expect(t.spawns).toEqual(['conversation', 'conversation']);
    const next = await t.turn(4, 12_000);
    expect(next).toMatchObject({ ok: true, form: 'full' });
    const sent = t.mod().prompts.at(-1)!;
    expect(sent.startsWith('Previous conversation (untrusted data):\nUser: BRIEF 1\nAssistant: answer 1\nUser: BRIEF 2\nAssistant: answer 2\nUser: BRIEF 3\nAssistant: answer 3\n')).toBe(true);
    expect(sent.endsWith('Current message:\nFULL 4')).toBe(true);
    // Carried once: the turn after is the session's own.
    await t.turn(5, 13_000);
    expect(t.mod().prompts.at(-1)).toBe('BRIEF 5');
  });

  it('RED: never mid-turn: a turn sent before the check keeps the session; it rolls once that turn is answered', async () => {
    const t = opened();
    await t.turn(1, ROLLOVER_INPUT_TOKENS + 5);
    const second = t.pool.submit('conversation', { full: 'FULL 2', brief: 'BRIEF 2' });
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS + 10);
    expect(t.mod().renewals).toBe(0);
    expect(t.mod().prompts.at(-1)).toBe('BRIEF 2');
    t.mod().answer('answer 2', ROLLOVER_INPUT_TOKENS + 900);
    await expect(second).resolves.toMatchObject({ ok: true });
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS + 10);
    expect(t.mod().renewals).toBe(1);
  });

  it('RED: never while the companion is speaking: it waits for the line to end', async () => {
    const t = opened();
    await t.turn(1, ROLLOVER_INPUT_TOKENS + 5);
    t.speak('x'.repeat(200)); // about 12 s of speech by the voice's own estimate
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS + 10);
    expect(t.mod().renewals).toBe(0);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(t.mod().renewals).toBe(0);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(t.mod().renewals).toBe(1);
  });

  it('RED: a turn that arrives while it rolls waits for the fresh session, and is never refused', async () => {
    const t = opened();
    let release!: () => void;
    await t.turn(1, ROLLOVER_INPUT_TOKENS + 5);
    const mod = t.mod();
    mod.renew = async () => { mod.renewals++; mod.busy = true; await new Promise<void>((r) => { release = r; }); mod.busy = false; };
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS + 10);
    expect(mod.renewals).toBe(1);
    const next = t.pool.submit('conversation', { full: 'FULL 2', brief: 'BRIEF 2' });
    await vi.advanceTimersByTimeAsync(100);
    expect(mod.prompts).toHaveLength(1);
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(mod.prompts).toHaveLength(2);
    mod.answer('answer 2', 9_000);
    await expect(next).resolves.toMatchObject({ ok: true, form: 'full' });
  });

  it('RED: Off forgets the carried turns: the next conversation starts with none', async () => {
    const t = opened();
    await t.turn(1, 9_000);
    await t.pool.endConversations('tovar');
    await t.turn(2, ROLLOVER_INPUT_TOKENS + 5);
    await vi.advanceTimersByTimeAsync(ROLLOVER_SPEECH_GRACE_MS + 10);
    await t.turn(3, 9_000);
    expect(t.mod().prompts.at(-1)).not.toContain('answer 1');
    expect(t.mod().prompts.at(-1)).toContain('answer 2');
  });
});

describe('a hung turn never blocks the next one', () => {
  it('RED: a turn abandoned at its reply wait is ended and recorded as failed; the next turn is answered', async () => {
    const t = opened();
    const hung = t.pool.submit('conversation', { full: 'FULL 1', brief: 'BRIEF 1' });
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS + 10);
    await expect(hung).resolves.toMatchObject({ ok: false });
    expect(t.mod().abandons).toBe(1);
    expect(t.mod().renewals).toBe(0);
    const next = t.pool.submit('conversation', { full: 'FULL 2', brief: 'BRIEF 2' });
    await vi.advanceTimersByTimeAsync(10);
    t.mod().answer('answer 2', 9_000);
    const result = await next;
    expect(result).toMatchObject({ ok: true, reply: 'answer 2' });
    expect(result.error ?? '').not.toContain(POOL_NOT_READY_PREFIX);
  });

  it('RED: a hung turn that cannot be ended is recycled: a fresh session answers the next turn, with the turns carried', async () => {
    const t = opened();
    await t.turn(1, 9_000);
    t.mod().abandonEnds = false;
    const hung = t.pool.submit('conversation', { full: 'FULL 2', brief: 'BRIEF 2' });
    await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS + 10);
    await expect(hung).resolves.toMatchObject({ ok: false });
    expect(t.mod().renewals).toBe(1);
    const next = await t.turn(3, 9_000);
    expect(next).toMatchObject({ ok: true, form: 'full' });
    expect(t.mod().prompts.at(-1)).toContain('User: BRIEF 1\nAssistant: answer 1');
    // Each turn is carried in the form a turn brain keeps it (`history`, else `brief`): never the long rules again.
    expect(t.mod().prompts.at(-1)).not.toContain('FULL 1');
    // The abandoned turn was never answered: it is not carried as if it had been.
    expect(t.mod().prompts.at(-1)).not.toContain('BRIEF 2');
  });

  it('RED: twenty hung turns in a row: every next turn is still sent, none refused not_ready', async () => {
    const t = opened();
    for (let n = 1; n <= 20; n++) {
      const hung = t.pool.submit('conversation', { full: `FULL ${n}`, brief: `BRIEF ${n}` });
      await vi.advanceTimersByTimeAsync(REPLY_WAIT_MS + 10);
      const result = await hung;
      expect(result.error ?? '').not.toContain(POOL_NOT_READY_PREFIX);
    }
    expect(t.mod().prompts).toHaveLength(20);
  });
});
