/**
 * The conversation brain's two new turns (the one-brain path):
 * - a chat mention is one turn on the conversation role, answered as text for chat, never spoken by this service;
 * - a mic turn may ask memory once: the brain's whole reply is an ASK-MEMORY line, Nakama reads its record, and the
 *   same mic turn goes again with the result fenced. A mention can never reach memory.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { ConversationService, SILENT_CLOSERS } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { MEMORY_ABILITY, MEMORY_RESULT_TAG } from './brainTurns.js';
import type { MemoryAsk } from '../memory/brainQuery.js';

interface TurnOpts { onInputConfirmed?: () => void; onPhrase?: (phrase: string) => void }
interface Sent { role: string; prompt: SessionPrompt; opts?: TurnOpts }

/** A pool that answers its turns in order with `results`, recording what each was sent; `phrases[i]` are streamed first. */
function fakePool(results: TurnResult[], phrases: string[][] = []) {
  const sent: Sent[] = [];
  const pool = {
    submit: (role: string, prompt: SessionPrompt, opts?: TurnOpts) => {
      const i = sent.length;
      sent.push({ role, prompt, opts });
      opts?.onInputConfirmed?.();
      for (const phrase of phrases[i] ?? []) opts?.onPhrase?.(phrase);
      return Promise.resolve(results[i] ?? { ok: false, error: 'no more turns', ms: 0 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  return { pool, sent };
}

function service(pool: CliPool, memory?: (ask: MemoryAsk) => string[] | null) {
  const spoken: string[] = [], turns: Array<{ user: string; reply: string }> = [];
  const asks: MemoryAsk[] = [];
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, onTurn: (t) => turns.push(t),
    ...(memory ? { memory: (ask) => { asks.push(ask); return memory(ask); } } : {}) });
  return { svc, spoken, turns, asks };
}

const events = () => log.info.mock.calls.map(([fields]) => fields as { evt?: string; why?: string }).filter((f) => f?.evt).map(({ evt, why }) => ({ evt, why }));

beforeEach(() => { vi.useFakeTimers(); log.info.mockClear(); });
afterEach(() => vi.useRealTimers());

describe('a mic turn may ask memory once', () => {
  it('the ask is run, the same mic turn goes again with the result fenced, and only the answer is spoken and saved', async () => {
    const f = fakePool([{ ok: true, reply: 'ASK-MEMORY viewer bob', ms: 700 }, { ok: true, reply: 'Bob has chatted fourteen times.', ms: 900 }]);
    const s = service(f.pool, () => ['bob has 14 saved lines', '[22:01:07] bob: hello there']);
    const turn = s.svc.converse('how many times has bob chatted?');
    await vi.advanceTimersByTimeAsync(10);
    const result = await turn;
    expect(s.asks).toEqual([{ ask: 'viewer', username: 'bob' }]);
    expect(f.sent).toHaveLength(2);
    expect(f.sent[0]!.prompt.full).toContain(MEMORY_ABILITY);
    const second = f.sent[1]!.prompt;
    expect(second.full).toContain('how many times has bob chatted?');
    expect(second.full).toContain(`<${MEMORY_RESULT_TAG}>`);
    expect(second.full).toContain('bob has 14 saved lines');
    expect(second.full).not.toContain(MEMORY_ABILITY); // one ask per turn: the second turn does not offer another
    expect(second.brief).toContain(`<${MEMORY_RESULT_TAG}>`);
    expect(s.spoken).toEqual(['Bob has chatted fourteen times.']);
    expect(result).toEqual({ ok: true, reply: 'Bob has chatted fourteen times.' });
    expect(s.turns).toEqual([{ user: 'how many times has bob chatted?', reply: 'Bob has chatted fourteen times.' }]);
  });

  it('a second ask in the same turn is not run: the turn ends as a failed one', async () => {
    const f = fakePool([{ ok: true, reply: 'ASK-MEMORY earlier', ms: 5 }, { ok: true, reply: 'ASK-MEMORY viewer bob', ms: 5 }]);
    const s = service(f.pool, () => ['[22:00:00] streamer: hello']);
    const turn = s.svc.converse('what did we talk about?');
    await vi.advanceTimersByTimeAsync(10);
    const result = await turn;
    expect(s.asks).toEqual([{ ask: 'earlier' }]);
    expect(f.sent).toHaveLength(2);
    expect(s.spoken).toEqual([SILENT_CLOSERS.failed]);
    expect(result.ok).toBe(false);
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'memory-ask-repeated' }, { evt: 'turn.closed', why: 'no-filler' }]);
  });

  it('an ask that is not on the allowlist is not an ask: nothing is read', async () => {
    for (const reply of ['ASK-MEMORY sql SELECT * FROM entries', 'ASK-MEMORY viewer ../../etc/passwd', 'ASK-MEMORY viewer bob; ASK-MEMORY earlier', 'ASK-MEMORY file C:\\Users']) {
      const f = fakePool([{ ok: true, reply, ms: 5 }]);
      const s = service(f.pool, () => ['never']);
      const turn = s.svc.converse('hello');
      await vi.advanceTimersByTimeAsync(10);
      await turn;
      expect(s.asks).toEqual([]);
      expect(f.sent).toHaveLength(1);
      expect(s.spoken).toEqual([SILENT_CLOSERS.failed]); // a malformed ask is refused (a failed turn) and never read aloud: only the closing line is
    }
  });

  it('an ask streamed as a phrase is never spoken', async () => {
    const f = fakePool([{ ok: true, reply: 'ASK-MEMORY earlier', ms: 5 }, { ok: true, reply: 'We talked about the wake word.', ms: 5 }], [['ASK-MEMORY earlier']]);
    const s = service(f.pool, () => ['[22:00:00] streamer: wake word']);
    const turn = s.svc.converse('what did we talk about earlier?');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(s.spoken).toEqual(['We talked about the wake word.']);
  });

  it('with no memory wired, or no store open, the ability is not offered and an ask is not run', async () => {
    const none = fakePool([{ ok: true, reply: 'Hello.', ms: 5 }]);
    const a = service(none.pool);
    const t1 = a.svc.converse('hi');
    await vi.advanceTimersByTimeAsync(10);
    await t1;
    expect(none.sent[0]!.prompt.full).not.toContain(MEMORY_ABILITY);

    const closed = fakePool([{ ok: true, reply: 'ASK-MEMORY earlier', ms: 5 }, { ok: true, reply: 'I cannot look that up right now.', ms: 5 }]);
    const b = service(closed.pool, () => null);
    const t2 = b.svc.converse('what did we talk about?');
    await vi.advanceTimersByTimeAsync(10);
    await t2;
    expect(closed.sent[1]!.prompt.full).toContain('memory is not available');
    expect(b.spoken).toEqual(['I cannot look that up right now.']);
  });
});
