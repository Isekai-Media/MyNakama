/**
 * The conversation brain's read-only questions of the memory file (the one-brain path). The request is a
 * fixed line from the brain, checked against an allowlist; the read goes through the paged reader with bound values;
 * what comes back is capped by name. Run against a real memory file in a temp folder.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryDb } from './record/store.js';
import { MemoryReader } from './record/reader.js';
import type { ChatEvent } from '../stream/chat/types.js';
import { SKILL_BOOK } from '@nakama/contracts/skillBook';
import {
  MEMORY_EARLIER_LINES_MAX, MEMORY_LINE_MAX_CHARS, MEMORY_RECENT_DIGESTS_MAX, MEMORY_RECENT_NONE, MEMORY_RECENT_WINDOW_MS, MEMORY_RESULT_MAX_LINES, MEMORY_VIEWER_LINES_MAX,
  answerMemoryAsk, isMemoryAskShaped, parseMemoryAsk,
} from './brainQuery.js';

let dir: string, db: MemoryDb, reader: MemoryReader;
const T0 = new Date(2026, 10, 12, 22, 0, 0).getTime();
const SESSION = 'stream-1';

function chat(i: number, username: string, message: string, extra: Partial<ChatEvent> = {}): ChatEvent {
  return { id: `chat-${username}-${i}`, ts: T0 + i * 1000, platform: 'twitch', userId: `id-${username}`, username, displayName: username.toUpperCase(), message, ...extra };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-brainquery-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  reader = new MemoryReader(db.db);
  db.startSession({ id: SESSION, startedAt: T0, source: 'manual', platforms: ['twitch'] } as never);
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('the request line', () => {
  it('only the two allowlisted asks parse, and only as the whole reply', () => {
    expect(parseMemoryAsk('ASK-MEMORY viewer bob')).toEqual({ ask: 'viewer', username: 'bob' });
    expect(parseMemoryAsk('  ASK-MEMORY viewer @Bob_42  ')).toEqual({ ask: 'viewer', username: 'bob_42' });
    expect(parseMemoryAsk('ASK-MEMORY earlier')).toEqual({ ask: 'earlier' });
    for (const no of ['ASK-MEMORY', 'ASK-MEMORY sql SELECT 1', 'ASK-MEMORY viewer', 'ASK-MEMORY viewer bob extra', 'ASK-MEMORY viewer ../x', 'ASK-MEMORY viewer bob%',
      'ASK-MEMORY viewer bob\nASK-MEMORY earlier', 'Sure. ASK-MEMORY earlier', 'ASK-MEMORY earlier please', 'ask-memory file C:\\x', `ASK-MEMORY viewer ${'a'.repeat(65)}`, '']) {
      expect(parseMemoryAsk(no), no).toBeNull();
    }
  });

  it('anything that opens like an ask is ask-shaped, valid or not, so it is never spoken or posted', () => {
    expect(isMemoryAskShaped('ASK-MEMORY sql SELECT 1')).toBe(true);
    expect(isMemoryAskShaped(' ask-memory viewer bob')).toBe(true);
    expect(isMemoryAskShaped('I will ask memory about bob.')).toBe(false);
  });

  it('the marker anywhere in a reply is ask-shaped: after other words, on a later line, in any case', () => {
    expect(isMemoryAskShaped('Thanks Alice!\nASK-MEMORY viewer bob')).toBe(true);
    expect(isMemoryAskShaped('Sure. ask-memory earlier')).toBe(true);
    expect(isMemoryAskShaped('A task-memory note is not the marker.')).toBe(false);
    expect(isMemoryAskShaped('')).toBe(false);
  });
});

describe('a viewer`s line count and history', () => {
  it('gives the count, first and last seen, and the newest visible lines with their times, newest last', async () => {
    for (let i = 0; i < 14; i++) db.chat(chat(i, 'bob', `line number ${i}`), SESSION);
    db.chat(chat(20, 'alice', 'alice speaks'), SESSION);
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'viewer', username: 'bob' }, { sessionId: SESSION, now: T0 + 60_000 })!;
    expect(lines[0]).toBe('viewer bob (BOB) on twitch: 14 saved lines, first seen 2026-11-12 22:00, last seen 2026-11-12 22:00');
    const said = lines.slice(1);
    expect(said).toHaveLength(MEMORY_VIEWER_LINES_MAX);
    expect(said.at(-1)).toBe('[2026-11-12 22:00:13] bob: line number 13');
    expect(said[0]).toBe(`[2026-11-12 22:00:04] bob: line number 4`);
    expect(lines.join('\n')).not.toContain('alice');
  });

  it('a hidden line and a test line are never given', async () => {
    db.chat(chat(1, 'bob', 'visible line'), SESSION);
    db.chat(chat(2, 'bob', 'hidden line'), SESSION, true);
    db.chat(chat(3, 'bob', 'test line', { test: true }), SESSION);
    db.flush();
    const text = (await answerMemoryAsk(reader, { ask: 'viewer', username: 'bob' }, { sessionId: SESSION, now: T0 })).join('\n');
    expect(text).toContain('visible line');
    expect(text).not.toContain('hidden line');
    expect(text).not.toContain('test line');
  });

  it('the name is matched whole: a part of a name, or a pattern, finds nobody', async () => {
    db.chat(chat(1, 'bobby', 'hi'), SESSION);
    db.flush();
    for (const username of ['bob', 'bobb', '%', '_____']) {
      expect(await answerMemoryAsk(reader, { ask: 'viewer', username }, { sessionId: SESSION, now: T0 })).toEqual([`no viewer named ${username} is in Nakama's record`]);
    }
  });

  it('a long line is cut to the named cap', async () => {
    db.chat(chat(1, 'bob', 'x'.repeat(900)), SESSION);
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'viewer', username: 'bob' }, { sessionId: SESSION, now: T0 })!;
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(MEMORY_LINE_MAX_CHARS);
  });
});

describe('what was said earlier in this stream', () => {
  it('gives the streamer`s sentences and the companion`s replies of the running session, in order, capped, with no chat', async () => {
    for (let i = 0; i < 40; i++) {
      db.mic({ type: 'mic.sentence', id: `mic-${i}`, text: `streamer sentence ${i}`, heardAt: T0 + i * 10_000, at: T0 + i * 10_000, fate: 'answered', personaId: 'tovar', replyIds: [] } as never);
      db.chat(chat(i * 10 + 5, 'bob', `chat noise ${i}`), SESSION);
    }
    db.flush();
    const lines = await answerMemoryAsk(reader, { ask: 'earlier' }, { sessionId: SESSION, now: T0 + 400_000 })!;
    expect(lines.length).toBeLessThanOrEqual(MEMORY_EARLIER_LINES_MAX + 1);
    expect(lines.length).toBeLessThanOrEqual(MEMORY_RESULT_MAX_LINES);
    expect(lines.at(-1)).toBe('[22:06:30] streamer: streamer sentence 39');
    expect(lines.join('\n')).not.toContain('chat noise');
    expect(lines.join('\n')).not.toContain('streamer sentence 0\n');
  });

  it('with no running session there is nothing to read, and it says so', async () => {
    expect(await answerMemoryAsk(reader, { ask: 'earlier' }, { sessionId: null, now: T0 })).toEqual(['no stream session is running, so there is nothing earlier to read']);
  });
});

describe('what happened lately: the session digests (ASK-MEMORY recent)', () => {
  it('parses one fixed line and nothing more', () => {
    expect(parseMemoryAsk('ASK-MEMORY recent')).toEqual({ ask: 'recent' });
    for (const no of ['ASK-MEMORY recent please', 'ASK-MEMORY recent\nASK-MEMORY earlier', 'ASK-MEMORY Recent 5']) expect(parseMemoryAsk(no), no).toBeNull();
  });

  it('answers from the record with no data-CLI call: the running session’s digests of the last half hour, newest last', async () => {
    db.saveSummary(SESSION, 'an hour ago chat argued about openings', T0 - 60 * 60_000);
    db.saveSummary(SESSION, 'twenty minutes ago the streamer won a long endgame', T0 - 20 * 60_000);
    db.saveSummary('another-stream', 'another stream entirely', T0 - 5 * 60_000);
    db.saveSummary(SESSION, 'just now chat is planning a rematch', T0 - 60_000);
    const digests = (sessionId: string | null, sinceAt: number) => db.summariesSince(sessionId, sinceAt, MEMORY_RECENT_DIGESTS_MAX);
    const lines = await answerMemoryAsk(reader, { ask: 'recent' }, { sessionId: SESSION, now: T0 }, { digests });
    expect(lines).toEqual(['[21:40] summary: twenty minutes ago the streamer won a long endgame', '[21:59] summary: just now chat is planning a rematch']);
    expect(MEMORY_RECENT_WINDOW_MS).toBe(30 * 60_000);
    const none = await answerMemoryAsk(reader, { ask: 'recent' }, { sessionId: 'quiet-stream', now: T0 }, { digests });
    expect(none).toEqual([MEMORY_RECENT_NONE]);
    expect(await answerMemoryAsk(reader, { ask: 'recent' }, { sessionId: SESSION, now: T0 })).toEqual([MEMORY_RECENT_NONE]); // no digests wired
  });
});

it('"recent" keeps a whole digest on its line: never cut at a chat line\'s length', async () => {
  const long = 'the streamer and chat '.repeat(22).trim(); // ~480 characters, under the digest's own bound
  db.saveSummary(SESSION, long, T0 - 60_000);
  const lines = await answerMemoryAsk(reader, { ask: 'recent' }, { sessionId: SESSION, now: T0 }, { digests: (s, since) => db.summariesSince(s, since, 6) });
  expect(lines).toEqual([`[21:59] summary: ${long}`]);
});

it('the Brain can reach every ask: the skill book\'s recall row names each one, "recent" included', () => {
  const recall = SKILL_BOOK.rows.find((r) => r.name === 'recall')!;
  for (const ask of ['viewer NAME', 'earlier', 'recent', 'session last', 'session YYYY-MM-DD']) expect(recall.does, ask).toContain(ask);
  expect(parseMemoryAsk('ASK-MEMORY recent')).toEqual({ ask: 'recent' });
});
