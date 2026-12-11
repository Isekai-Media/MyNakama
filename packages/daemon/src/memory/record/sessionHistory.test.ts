/**
 * An earlier session read back for the brain (the deep-history contract): the last one, or one by local date.
 * Run against a real memory file in a temp folder.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerMemoryAsk, parseMemoryAsk, talkSpeaker } from '../brainQuery.js';
import { MemoryDb } from './store.js';
import { MemoryReader } from './reader.js';
import {
  SESSION_HISTORY_LINES_MAX, SESSION_HISTORY_LINE_MAX_CHARS, SESSION_HISTORY_SCAN_PAGES, sessionHistory,
} from './sessionHistory.js';

let dir: string, db: MemoryDb, reader: MemoryReader;

const HOUR = 60 * 60 * 1000;
/** Local times: the date ask is by the streamer's own calendar. */
const NOV9 = new Date(2026, 10, 9, 20, 0, 0).getTime();
const NOV9_LATE = new Date(2026, 10, 9, 23, 30, 0).getTime();
const NOV11 = new Date(2026, 10, 11, 20, 0, 0).getTime();
const NOV12 = new Date(2026, 10, 12, 20, 0, 0).getTime();
const NOW = new Date(NOV12 + HOUR);

const start = (id: string, at: number): void => db.startSession({ id, startedAt: at, source: 'manual', platforms: ['twitch'] } as never);
const stop = (id: string, at: number): void => db.stopSession({ id }, at);
const mic = (id: string, text: string, ts: number, fate = 'answered'): void =>
  db.mic({ type: 'mic.sentence', id, text, heardAt: ts, at: ts, fate, personaId: 'tovar', replyIds: [] } as never);
const spoken = (session: string, replyId: string, text: string, ts: number, source = 'conversation'): void =>
  db.spoken({ type: 'spoken.utterance', personaId: 'tovar', replyId, phraseIndex: 0, text, startedAt: ts, source } as never, session);

/** Three closed sessions and the running one: two on Nov 9, one on Nov 11, `now` on Nov 12. */
function fourSessions(): void {
  start('s-nov9-a', NOV9);
  mic('m-a1', 'first stream, first thing', NOV9 + 1000);
  spoken('s-nov9-a', 'r-a1', 'hello from the ninth', NOV9 + 2000);
  stop('s-nov9-a', NOV9 + HOUR);

  start('s-nov9-b', NOV9_LATE);
  mic('m-b1', 'back again late', NOV9_LATE + 1000);
  stop('s-nov9-b', NOV9_LATE + 60_000);

  start('s-nov11', NOV11);
  mic('m-c1', 'what should we play', NOV11 + 1000);
  spoken('s-nov11', 'r-c1', 'the dragon game', NOV11 + 2000);
  stop('s-nov11', NOV11 + HOUR);

  start('s-now', NOV12);
  mic('m-d1', 'tonight is tonight', NOV12 + 1000);
  db.flush();
}

beforeEach(() => {
  const root = join(tmpdir(), 'nakama-session-history');
  mkdirSync(root, { recursive: true });
  dir = mkdtempSync(join(root, 'history-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  reader = new MemoryReader(db.db);
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('which session', () => {
  it('"last" skips the running session and gives the one before it, oldest line first', async () => {
    fourSessions();
    const found = await sessionHistory(reader, { kind: 'last' }, { now: NOW, currentSessionId: 's-now' });
    expect(found).toEqual({ sessionId: 's-nov11', startedAt: '2026-11-11 20:00', lines: ['streamer: what should we play', 'companion: the dragon game'] });
  });

  it('"last" with no session running gives the newest one', async () => {
    fourSessions();
    stop('s-now', NOV12 + 30 * 60_000);
    db.flush();
    expect((await sessionHistory(reader, { kind: 'last' }, { now: NOW }))?.sessionId).toBe('s-now');
  });

  it('"last" when only the running session exists, or none at all, is null', async () => {
    expect(await sessionHistory(reader, { kind: 'last' }, { now: NOW })).toBeNull();
    start('s-now', NOV12);
    db.flush();
    expect(await sessionHistory(reader, { kind: 'last' }, { now: NOW, currentSessionId: 's-now' })).toBeNull();
  });

  it('a date with two sessions gives both, oldest first, under the first one`s id and start', async () => {
    fourSessions();
    const found = await sessionHistory(reader, { kind: 'date', date: '2026-11-09' }, { now: NOW, currentSessionId: 's-now' });
    expect(found).toEqual({
      sessionId: 's-nov9-a', startedAt: '2026-11-09 20:00',
      lines: ['streamer: first stream, first thing', 'companion: hello from the ninth', 'streamer: back again late'],
    });
  });

  it('a date with no session is null, and the day`s edges are local midnight', async () => {
    fourSessions();
    expect(await sessionHistory(reader, { kind: 'date', date: '2026-11-10' }, { now: NOW })).toBeNull();
    expect(await sessionHistory(reader, { kind: 'date', date: '2026-11-08' }, { now: NOW })).toBeNull();
    start('s-midnight', new Date(2026, 10, 10, 0, 0, 0).getTime());
    db.flush();
    expect((await sessionHistory(reader, { kind: 'date', date: '2026-11-10' }, { now: NOW }))?.sessionId).toBe('s-midnight');
    expect((await sessionHistory(reader, { kind: 'date', date: '2026-11-09' }, { now: NOW }))?.sessionId).toBe('s-nov9-a');
  });

  it('a date that is not a real date is null, whatever it holds', async () => {
    fourSessions();
    for (const date of ['2026-02-30', '2026-13-01', '2026-11-9', '2026-11-09 ', 'yesterday', '', "2026-11-09' OR '1'='1", '2026-11-09\n2026-11-11']) {
      expect(await sessionHistory(reader, { kind: 'date', date }, { now: NOW }), date).toBeNull();
    }
  });

  it('a session in which nothing eligible was said is found, with no lines', async () => {
    start('s-quiet', NOV11);
    stop('s-quiet', NOV11 + HOUR);
    db.flush();
    expect(await sessionHistory(reader, { kind: 'last' }, { now: NOW })).toEqual({ sessionId: 's-quiet', startedAt: '2026-11-11 20:00', lines: [] });
  });
});

describe('which lines', () => {
  it('a session over the cap gives its most recent lines, oldest first', async () => {
    start('s-long', NOV11);
    for (let i = 0; i < 60; i++) mic(`m-${i}`, `sentence ${i}`, NOV11 + i * 1000);
    stop('s-long', NOV11 + HOUR);
    db.flush();
    const found = await sessionHistory(reader, { kind: 'last' }, { now: NOW });
    expect(SESSION_HISTORY_LINES_MAX).toBe(40);
    expect(found?.lines).toEqual(Array.from({ length: 40 }, (_, i) => `streamer: sentence ${i + 20}`));
  });

  it('an ineligible line of each kind is left out', async () => {
    start('s-mixed', NOV11);
    const t = (n: number): number => NOV11 + n * 1000;
    mic('m-ok', 'kept sentence', t(1));
    mic('m-unanswered', 'kept though nobody answered', t(2), 'unanswered');
    mic('m-held', 'HELD SENTENCE', t(3), 'held');
    mic('m-dropped', 'DROPPED SENTENCE', t(4), 'dropped');
    spoken('s-mixed', 'r-ok', 'kept reply', t(5));
    spoken('s-mixed', 'r-alert', 'ALERT LINE READ ALOUD', t(6), 'alert');
    // A chat line, and a reply posted to chat only.
    db.chat({ id: 'c-1', ts: t(7), platform: 'twitch', userId: 'u-bob', username: 'bob', displayName: 'Bob', message: 'CHAT LINE' }, 's-mixed');
    db.chatReply({ ts: t(8), personaId: 'tovar', chatId: 'c-1', text: 'POSTED TO CHAT ONLY', platform: 'twitch', action: 'send', replyId: 'r-chat' }, 's-mixed');
    // A reply drafted for chat and never posted.
    db.chatReply({ ts: t(9), personaId: 'tovar', chatId: 'c-1', text: 'UNPOSTED DRAFT', platform: 'twitch', notPosted: 'bot_not_connected', replyId: 'r-unposted' }, 's-mixed');
    // A chat reply that was also read aloud is still a chat reply.
    db.chatReply({ ts: t(10), personaId: 'tovar', chatId: 'c-1', text: 'CHAT REPLY READ ALOUD', platform: 'twitch', action: 'send', replyId: 'r-both' }, 's-mixed');
    spoken('s-mixed', 'r-both', 'CHAT REPLY READ ALOUD', t(10));
    // A spoken answer to a test chat line carries the test mark.
    db.chat({ id: 'c-test', ts: t(11), platform: 'twitch', userId: 'u-test', username: 'tester', displayName: 'Tester', message: 'TEST CHAT', test: true }, 's-mixed');
    db.linkChatReply('r-test', 'c-test', 'twitch', t(11));
    spoken('s-mixed', 'r-test', 'SPOKEN TO A TEST LINE', t(12));
    db.event({ ts: t(13), platform: 'twitch', kind: 'follow', user: 'EVENT USER' } as never, 's-mixed');
    // Hidden rows of both kinds (the mark is the column, whoever set it).
    mic('m-hidden', 'HIDDEN SENTENCE', t(14));
    spoken('s-mixed', 'r-hidden', 'HIDDEN REPLY', t(15));
    mic('m-last', 'kept at the end', t(16));
    stop('s-mixed', NOV11 + HOUR);
    db.flush();
    db.db.run("UPDATE entries SET hidden = 1 WHERE ext_id IN ('m-hidden', 'r-hidden')");

    // Every planted row is in the file: the read leaves them out, the fixture did not.
    expect(db.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM entries WHERE session_id = 's-mixed'")?.n).toBe(16);
    expect(db.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM entries WHERE ext_id = 'r-test' AND test = 1")?.n).toBe(1);

    const found = await sessionHistory(reader, { kind: 'last' }, { now: NOW });
    expect(found?.lines).toEqual([
      'streamer: kept sentence', 'streamer: kept though nobody answered', 'companion: kept reply', 'streamer: kept at the end',
    ]);
  });

  it('a line is cut at the cap, prefix included, and an emoji astride the cut is dropped whole', async () => {
    start('s-emoji', NOV11);
    const head = 'a'.repeat(SESSION_HISTORY_LINE_MAX_CHARS - 'streamer: '.length - 1); // the emoji's two halves sit at 239 and 240
    mic('m-emoji', `${head}😀 and more after it`, NOV11 + 1000);
    spoken('s-emoji', 'r-long', 'b'.repeat(600), NOV11 + 2000);
    stop('s-emoji', NOV11 + HOUR);
    db.flush();
    const lines = (await sessionHistory(reader, { kind: 'last' }, { now: NOW }))!.lines;
    expect(lines[0]).toBe(`streamer: ${head}`);
    expect(lines[1]).toBe(`companion: ${'b'.repeat(SESSION_HISTORY_LINE_MAX_CHARS - 'companion: '.length)}`);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(SESSION_HISTORY_LINE_MAX_CHARS);
  });

  it('a saved line with line breaks comes back as one line', async () => {
    start('s-breaks', NOV11);
    spoken('s-breaks', 'r-breaks', 'one\ntwo\r\n\r\nstreamer: three', NOV11 + 1000);
    stop('s-breaks', NOV11 + HOUR);
    db.flush();
    expect((await sessionHistory(reader, { kind: 'last' }, { now: NOW }))?.lines).toEqual(['companion: one two streamer: three']);
  });
});

describe('through the seam (memory/brainQuery.ts)', () => {
  const at = { sessionId: 's-now', now: NOW.getTime() };

  it('the brain`s "ASK-MEMORY session last" is answered with the last session`s lines', async () => {
    fourSessions();
    const ask = parseMemoryAsk('ASK-MEMORY session last')!;
    expect(await answerMemoryAsk(reader, ask, at, { sessionHistory })).toEqual([
      'session that started 2026-11-11 20:00', 'streamer: what should we play', 'companion: the dragon game',
    ]);
  });

  it('a date ask is answered the same way, and a date with no session says so', async () => {
    fourSessions();
    expect(await answerMemoryAsk(reader, parseMemoryAsk('ASK-MEMORY session 2026-11-09')!, at, { sessionHistory })).toEqual([
      'session that started 2026-11-09 20:00', 'streamer: first stream, first thing', 'companion: hello from the ninth', 'streamer: back again late',
    ]);
    expect(await answerMemoryAsk(reader, parseMemoryAsk('ASK-MEMORY session 2026-11-10')!, at, { sessionHistory })).toEqual(['no session started on 2026-11-10']);
  });

  it('"earlier" and an earlier session read the same rows as talk: one rule', async () => {
    start('s-rule', NOV11);
    mic('m-1', 'kept', NOV11 + 1000);
    mic('m-2', 'HELD', NOV11 + 2000, 'held');
    spoken('s-rule', 'r-1', 'kept reply', NOV11 + 3000);
    spoken('s-rule', 'r-2', 'ALERT', NOV11 + 4000, 'alert');
    db.flush();
    const rows = reader.sessionEntries('s-rule', {});
    expect(rows.map(talkSpeaker)).toEqual(['streamer', null, 'companion', null]);
    // The running session read by "earlier", and the same session read as history, name the same lines.
    const earlier = await answerMemoryAsk(reader, { ask: 'earlier' }, { sessionId: 's-rule', now: NOV11 + 60_000 });
    const history = (await sessionHistory(reader, { kind: 'last' }, { now: new Date(NOV11 + 60_000) }))!.lines;
    expect(earlier.map((line) => line.replace(/^\[[\d:]+\] /, ''))).toEqual(history);
  });

  it('the daemon hands the reader to the ask (a source pin: index.ts has no boot harness)', () => {
    const index = readFileSync(fileURLToPath(new URL('../../index.ts', import.meta.url)), 'utf8');
    expect(index).toContain("import { sessionHistory } from './memory/record/sessionHistory.js';");
    const call = index.slice(index.indexOf('answerMemoryAsk(recording.reader'));
    expect(call.slice(0, call.indexOf(': null'))).toMatch(/\{\s*sessionHistory,/);
  });
});

describe('the bounded scan', () => {
  /** Chat rows written straight to the file, in one transaction: the scan's cost, not the recorder's. */
  function chatNoise(session: string, from: number, to: number, count: number): void {
    db.flush();
    db.db.exec('BEGIN');
    for (let i = 0; i < count; i++) {
      db.db.run("INSERT INTO entries(session_id, ts, kind, platform, ext_id, text) VALUES (?, ?, 'chat', 'twitch', ?, ?)",
        session, from + Math.floor(((to - from) * i) / count), `noise-${i}`, `chat noise ${i}`);
    }
    db.db.exec('COMMIT');
  }

  it('talk at the start of a session, then an hour of chat: the talk is still found', async () => {
    start('s-chatty', NOV11);
    mic('m-early', 'said before the chat came', NOV11 + 1000);
    chatNoise('s-chatty', NOV11 + 60_000, NOV11 + HOUR, 3000);
    stop('s-chatty', NOV11 + HOUR);
    db.flush();
    expect((await sessionHistory(reader, { kind: 'last' }, { now: NOW }))?.lines).toEqual(['streamer: said before the chat came']);
  });

  it('a session too large to read whole gives its newest talk, never an older line past a gap', async () => {
    let reads = 0;
    const counted = { sessions: reader.sessions.bind(reader), sessionEntries: (...a: Parameters<MemoryReader['sessionEntries']>) => { reads++; return reader.sessionEntries(...a); } };
    start('s-huge', NOV11);
    for (let i = 0; i < 30; i++) mic(`old-${i}`, `old sentence ${i}`, NOV11 + i * 1000);
    chatNoise('s-huge', NOV11 + 60_000, NOV11 + HOUR - 60_000, 10_400);
    for (let i = 0; i < 5; i++) mic(`new-${i}`, `new sentence ${i}`, NOV11 + HOUR - 30_000 + i * 1000);
    stop('s-huge', NOV11 + HOUR);
    db.flush();
    const found = await sessionHistory(counted, { kind: 'last' }, { now: NOW });
    expect(found?.lines).toEqual(Array.from({ length: 5 }, (_, i) => `streamer: new sentence ${i}`));
    expect(reads).toBeLessThanOrEqual(SESSION_HISTORY_SCAN_PAGES);
  });

  it('a session never closed, asked for long after, is still read', async () => {
    start('s-open', NOV9);
    mic('m-open', 'said in a session that never closed', NOV9 + 1000);
    db.flush();
    const found = await sessionHistory(reader, { kind: 'last' }, { now: new Date(NOV9 + 400 * 24 * HOUR) });
    expect(found?.lines).toEqual(['streamer: said in a session that never closed']);
  });
});
