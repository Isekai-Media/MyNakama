/**
 * A review's three findings on the memory read (the one-brain path), and the session asks:
 * - "earlier" gives the most recent conversation, however much chat came after or between;
 * - a viewer is found by the exact name, however many other names hold it;
 * - "earlier" is the spoken conversation only: a chat reply and a withheld draft are not the companion talking;
 * - a viewer's read spans every session;
 * - `ASK-MEMORY session last` and `ASK-MEMORY session <date>` parse, and are answered through an injected reader.
 * Run against a real memory file in a temp folder.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryDb } from './record/store.js';
import { MemoryReader, PAGE_MAX } from './record/reader.js';
import type { ChatEvent } from '../stream/chat/types.js';
import {
  MEMORY_EARLIER_LINES_MAX, MEMORY_RESULT_MAX_CHARS, SESSIONS_UNAVAILABLE,
  answerMemoryAsk, parseMemoryAsk, type SessionHistoryRead,
} from './brainQuery.js';

let dir: string, db: MemoryDb, reader: MemoryReader;
const T0 = new Date(2026, 10, 12, 22, 0, 0).getTime();
const SESSION = 'stream-1';
const at = (now: number) => ({ sessionId: SESSION, now });

function chat(i: number, username: string, message: string, ts = T0 + i * 1000): ChatEvent {
  return { id: `chat-${username}-${i}`, ts, platform: 'twitch', userId: `id-${username}`, username, displayName: username.toUpperCase(), message };
}
const mic = (id: string, text: string, ts: number, fate = 'answered'): void =>
  db.mic({ type: 'mic.sentence', id, text, heardAt: ts, at: ts, fate, personaId: 'tovar', replyIds: [] } as never);
const spoken = (replyId: string, text: string, ts: number, source = 'conversation'): void =>
  db.spoken({ type: 'spoken.utterance', personaId: 'tovar', replyId, phraseIndex: 0, text, startedAt: ts, source } as never, SESSION);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-brainquery-fix-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  reader = new MemoryReader(db.db);
  db.startSession({ id: SESSION, startedAt: T0, source: 'manual', platforms: ['twitch'] } as never);
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('finding 1: "earlier" is the most recent conversation, chosen before any cap', () => {
  it('more than ten pages of chat, then one microphone sentence: the sentence is given', async () => {
    for (let i = 0; i < 2000; i++) db.chat(chat(i, `viewer${i % 40}`, `chat noise ${i}`, T0 + i * 100), SESSION);
    mic('mic-late', 'the one thing I said', T0 + 300_000);
    db.flush();
    expect(await answerMemoryAsk(reader, { ask: 'earlier' }, at(T0 + 400_000))).toEqual(['[22:05:00] streamer: the one thing I said']);
  });

  it('old sentences, a long run of chat, then a newer talk: the newer talk is given, newest last', async () => {
    for (let i = 0; i < 30; i++) mic(`old-${i}`, `old sentence ${i}`, T0 + i * 1000);
    for (let i = 0; i < 2000; i++) db.chat(chat(i, `viewer${i % 40}`, `chat noise ${i}`, T0 + 60_000 + i * 100), SESSION);
    for (let i = 0; i < 5; i++) mic(`new-${i}`, `new sentence ${i}`, T0 + 600_000 + i * 1000);
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'earlier' }, at(T0 + 700_000));
    expect(lines.at(-1)).toBe('[22:10:04] streamer: new sentence 4');
    expect(lines.filter((l) => l.includes('new sentence'))).toHaveLength(5);
    expect(lines.length).toBeLessThanOrEqual(MEMORY_EARLIER_LINES_MAX);
    // Oldest first, and of the old ones only the newest are kept.
    expect(lines[0]).toBe('[22:00:11] streamer: old sentence 11');
    expect(lines.join('\n')).not.toContain('chat noise');
  });

  it('the whole result fits the fence: the oldest lines give way, never the newest', async () => {
    for (let i = 0; i < 30; i++) mic(`long-${i}`, `sentence ${i} ${'word '.repeat(80)}`, T0 + i * 1000);
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'earlier' }, at(T0 + 60_000));
    expect(lines.join('\n').length).toBeLessThanOrEqual(MEMORY_RESULT_MAX_CHARS - 200);
    expect(lines.at(-1)).toContain('sentence 29 ');
  });
});

describe('finding 2: a viewer is found by the exact name before any limit', () => {
  it('more names that hold "bob" than one page, all seen later: bob is still found', async () => {
    db.chat(chat(0, 'bob', 'bob was here'), SESSION);
    for (let i = 1; i <= PAGE_MAX + 30; i++) db.chat(chat(i, `xbob${i}`, 'hi'), SESSION);
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'viewer', username: 'bob' }, at(T0 + 600_000));
    expect(lines[0]).toMatch(/^viewer bob \(BOB\) on twitch: 1 saved lines/);
    expect(lines.at(-1)).toBe('[2026-11-12 22:00:00] bob: bob was here');
  });

  it('fifty names that hold "bob", all seen later: bob is still found', async () => {
    db.chat(chat(0, 'bob', 'bob was here'), SESSION);
    for (let i = 1; i <= 50; i++) db.chat(chat(i, `bob_${i}`, 'hi'), SESSION);
    db.flush();
    expect((await answerMemoryAsk(reader, { ask: 'viewer', username: 'bob' }, at(T0 + 600_000)))[0]).toMatch(/^viewer bob \(BOB\)/);
  });
});

describe('finding 3: "earlier" is the spoken conversation only', () => {
  it('a reply posted to chat, a draft withheld from chat, an alert line and a mention reply read aloud are not the companion talking', async () => {
    mic('mic-1', 'how is the run going', T0 + 1000);
    spoken('c-1', 'It is going well.', T0 + 2000);
    db.chat(chat(3, 'bob', '@tovar hello'), SESSION);
    db.chatReply({ ts: T0 + 4000, personaId: 'tovar', chatId: 'chat-bob-3', text: 'posted to chat only', platform: 'twitch', action: 'send', replyId: 'r-1' }, SESSION);
    db.chatReply({ ts: T0 + 5000, personaId: 'tovar', chatId: 'chat-bob-3', text: 'withheld draft', platform: 'twitch', notPosted: 'bot_not_connected', replyId: 'r-2' }, SESSION);
    spoken('r-3', 'mention reply read aloud', T0 + 6000, 'chat');
    spoken('s-1', 'thanks for the follow', T0 + 7000, 'alert');
    db.flush();
    expect(await answerMemoryAsk(reader, { ask: 'earlier' }, at(T0 + 60_000))).toEqual([
      '[22:00:01] streamer: how is the run going',
      '[22:00:02] companion: It is going well.',
    ]);
  });

  it('chat replies never push the real conversation out of the result', async () => {
    mic('mic-1', 'remember the snack', T0 + 1000);
    spoken('c-1', 'Mango mochi, got it.', T0 + 2000);
    for (let i = 0; i < 40; i++) {
      db.chat(chat(10 + i, 'bob', `@tovar question ${i}`), SESSION);
      db.chatReply({ ts: T0 + 11_000 + i * 1000, personaId: 'tovar', chatId: `chat-bob-${10 + i}`, text: `chat answer ${i}`, platform: 'twitch', action: 'send', replyId: `r-${i}` }, SESSION);
    }
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'earlier' }, at(T0 + 120_000));
    expect(lines).toEqual(['[22:00:01] streamer: remember the snack', '[22:00:02] companion: Mango mochi, got it.']);
  });
});

describe('a viewer`s read spans every session', () => {
  it('the count, first seen and the lines come from an earlier session as well as the running one', async () => {
    const before = T0 - 3 * 24 * 60 * 60 * 1000;
    db.startSession({ id: 'stream-0', startedAt: before, source: 'manual', platforms: ['twitch'] } as never);
    db.chat(chat(1, 'bob', 'said three days ago', before + 1000), 'stream-0');
    db.chat(chat(2, 'bob', 'said tonight'), SESSION);
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'viewer', username: 'bob' }, at(T0 + 60_000));
    expect(lines[0]).toBe('viewer bob (BOB) on twitch: 2 saved lines, first seen 2026-11-09 22:00, last seen 2026-11-12 22:00');
    expect(lines.slice(1)).toEqual(['[2026-11-09 22:00:01] bob: said three days ago', '[2026-11-12 22:00:02] bob: said tonight']);
  });
});

describe('the session asks (the deep-history contract)', () => {
  it('"session last" and a real date parse; anything else does not', () => {
    expect(parseMemoryAsk('ASK-MEMORY session last')).toEqual({ ask: 'session', selector: { kind: 'last' } });
    expect(parseMemoryAsk('ASK-MEMORY session 2026-11-09')).toEqual({ ask: 'session', selector: { kind: 'date', date: '2026-11-09' } });
    expect(parseMemoryAsk('ASK-MEMORY session 2024-02-29')).toEqual({ ask: 'session', selector: { kind: 'date', date: '2024-02-29' } });
    for (const no of ['ASK-MEMORY session', 'ASK-MEMORY session 2026-02-30', 'ASK-MEMORY session 2026-13-01', 'ASK-MEMORY session 2026-00-10', 'ASK-MEMORY session 2025-02-29',
      'ASK-MEMORY session 2026-11-9', 'ASK-MEMORY session yesterday', 'ASK-MEMORY session last week', 'ASK-MEMORY session LAST', 'ASK-MEMORY session 2026-11-09 extra',
      'ASK-MEMORY session ../2026-11-09', 'ASK-MEMORY session 12', 'ASK-MEMORY session stream-1']) {
      expect(parseMemoryAsk(no), no).toBeNull();
    }
  });

  it('with no reader wired, a session ask is answered "not available yet" and logged, and nothing is read', async () => {
    const note = vi.fn();
    expect(await answerMemoryAsk(reader, { ask: 'session', selector: { kind: 'last' } }, at(T0), { note })).toEqual([SESSIONS_UNAVAILABLE]);
    expect(SESSIONS_UNAVAILABLE).toContain('earlier sessions are not available yet');
    expect(note).toHaveBeenCalledWith('session-history-unwired');
  });

  it('with the reader wired, it is called with the contract`s arguments and its lines come back under a heading, newest kept', async () => {
    const calls: unknown[][] = [];
    const sessionHistory: SessionHistoryRead<MemoryReader> = async (r, selector, opts) => {
      calls.push([r, selector, opts]);
      return { sessionId: 'stream-0', startedAt: '2026-11-09T22:00:00.000', lines: Array.from({ length: 40 }, (_, i) => `streamer: line ${i} ${'word '.repeat(60)}`) };
    };
    const lines = await answerMemoryAsk(reader, { ask: 'session', selector: { kind: 'date', date: '2026-11-09' } }, at(T0 + 5000), { sessionHistory });
    expect(calls).toEqual([[reader, { kind: 'date', date: '2026-11-09' }, { now: new Date(T0 + 5000), currentSessionId: SESSION }]]);
    expect(lines[0]).toBe('session that started 2026-11-09T22:00:00.000');
    expect(lines.at(-1)).toContain('streamer: line 39 ');
    expect(lines.join('\n').length).toBeLessThanOrEqual(MEMORY_RESULT_MAX_CHARS - 200);
  });

  it('no such session, and a reader that throws, are plain lines and never a lost turn', async () => {
    expect(await answerMemoryAsk(reader, { ask: 'session', selector: { kind: 'last' } }, at(T0), { sessionHistory: async () => null }))
      .toEqual(['there is no earlier session in Nakama`s record'.replace('`', "'")]);
    expect(await answerMemoryAsk(reader, { ask: 'session', selector: { kind: 'date', date: '2026-11-01' } }, at(T0), { sessionHistory: async () => null }))
      .toEqual(['no session started on 2026-11-01']);
    const note = vi.fn();
    expect(await answerMemoryAsk(reader, { ask: 'session', selector: { kind: 'last' } }, at(T0), { sessionHistory: async () => { throw new Error('boom'); }, note }))
      .toEqual([SESSIONS_UNAVAILABLE]);
    expect(note).toHaveBeenCalledWith('session-history-failed');
  });

  it('with no running session, the reader is asked with no current session', async () => {
    const seen: unknown[] = [];
    await answerMemoryAsk(reader, { ask: 'session', selector: { kind: 'last' } }, { sessionId: null, now: T0 }, { sessionHistory: async (_r, _s, opts) => { seen.push(opts); return null; } });
    expect(seen).toEqual([{ now: new Date(T0) }]);
  });
});
