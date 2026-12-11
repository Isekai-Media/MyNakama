/**
 * record/recorder + reader: the bus listener that saves everything, and the paged reads.
 * The recorder is the store's only caller; rows are keyed by session and viewer, never by brain.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../../core/eventBus.js';
import type { ChatHiddenMark, ChatVisibility, DaemonEvent, MicSentenceEvent } from '../../core/events.js';
import { MemoryDb } from './store.js';
import { MemoryReader, PAGE_MAX } from './reader.js';
import { Recorder, RESUME_WINDOW_MS, resumeSession } from './recorder.js';
import { PERSONA_OFF_GRACE_MS, StreamSessions } from './session.js';

vi.mock('../../core/logger.js', () => ({ logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} } }));

let dir: string;
let db: MemoryDb | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-recorder-test-')); });
afterEach(() => { try { db?.close(); } catch { /* closed */ } db = undefined; rmSync(dir, { recursive: true, force: true }); vi.useRealTimers(); });
const file = () => join(dir, 'nakama-memory.db');

function setup(savingHeard?: () => boolean) {
  const bus = new EventBus();
  db = MemoryDb.open({ path: file() });
  let n = 0;
  const sessions = new StreamSessions({ bus, newId: () => `s${++n}` });
  const recorder = new Recorder({ bus, db, sessions, savingHeard });
  const reader = new MemoryReader(db.db);
  const rows = () => db!.db.all<Record<string, unknown>>('SELECT * FROM entries ORDER BY id');
  return { bus, db, sessions, recorder, reader, rows, pub: (e: DaemonEvent) => bus.publish(e) };
}
const chat = (id: string, over: Record<string, unknown> = {}) => ({
  id, ts: 1000, platform: 'twitch' as const, userId: 'u1', username: 'viewer', displayName: 'Viewer', message: `line ${id}`, raw: { secret: 'payload' }, ...over,
});
const visibility = (marks: Array<Partial<ChatHiddenMark>>): ChatVisibility => ({ session: 'x', revision: 1, events: [], marks: marks as ChatHiddenMark[] });
const mark = (id: string, over: Partial<ChatHiddenMark> = {}): Partial<ChatHiddenMark> =>
  ({ id, scope: 'line', chatEventId: 'c1', platform: 'twitch', at: 5000, reportedControl: 'desk', buffered: true, ...over });

describe('sessions', () => {
  it('a session is a row: started, then stopped with its end and platforms', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    f.sessions.streamSignal({ kind: 'online', platform: 'youtube', ts: 1500 });
    expect(f.db.db.all('SELECT id, started_at, ended_at, source FROM sessions')).toEqual([{ id: 's1', started_at: 1000, ended_at: null, source: 'streamerbot' }]);
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 2000 });
    f.sessions.streamSignal({ kind: 'offline', platform: 'youtube', ts: 3000 });
    expect(f.db.db.all('SELECT id, ended_at, platforms FROM sessions')).toEqual([{ id: 's1', ended_at: 3000, platforms: '["twitch","youtube"]' }]);
  });

  it('every row carries the session it was said in; a line said outside any session has none', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('before') });
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    f.pub({ type: 'chat.message', chat: chat('during') });
    expect(f.rows().map((r) => [r.ext_id, r.session_id])).toEqual([['before', null], ['during', 's1']]);
  });

  describe('after a restart mid-stream', () => {
    function restart(lastRowAt: number, now: number, source: 'streamerbot' | 'persona-on' = 'streamerbot') {
      const first = MemoryDb.open({ path: file() });
      first.startSession({ id: 'live', startedAt: 1000, source, platforms: source === 'streamerbot' ? ['twitch'] : [] });
      first.chat(chat('c1', { ts: lastRowAt }), 'live');
      first.abandon();
      const bus = new EventBus();
      db = MemoryDb.open({ path: file() });
      const sessions = new StreamSessions({ bus });
      new Recorder({ bus, db, sessions });
      const resumed = resumeSession(db, sessions, now);
      return { bus, sessions, resumed, db };
    }

    it('the open session is resumed when its last row is recent: the next line joins the same session', () => {
      const f = restart(50_000, 50_000 + RESUME_WINDOW_MS);
      expect(f.resumed?.id).toBe('live');
      expect(f.sessions.current()).toMatchObject({ id: 'live', source: 'streamerbot', platforms: ['twitch'] });
      f.bus.publish({ type: 'chat.message', chat: chat('c2') });
      expect(f.db.db.all('SELECT DISTINCT session_id FROM entries')).toEqual([{ session_id: 'live' }]);
      f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 99_000 });
      expect(f.db.db.all('SELECT ended_at FROM sessions')).toEqual([{ ended_at: 99_000 }]);
    });

    it('a session whose last row is old is closed at that row’s time, and nothing is resumed', () => {
      const f = restart(50_000, 50_000 + RESUME_WINDOW_MS + 1);
      expect(f.resumed).toBeNull();
      expect(f.sessions.current()).toBeNull();
      expect(f.db.db.all('SELECT id, ended_at FROM sessions')).toEqual([{ id: 'live', ended_at: 50_000 }]);
    });

    it('a resumed persona-on session ends after the grace if no persona comes back On', () => {
      vi.useFakeTimers(); vi.setSystemTime(60_000);
      const f = restart(50_000, 60_000, 'persona-on');
      expect(f.sessions.current()?.id).toBe('live');
      vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS);
      expect(f.sessions.current()).toBeNull();
      expect(f.db.db.all('SELECT ended_at FROM sessions')).toEqual([{ ended_at: 50_000 }]);
    });

    it('a resumed persona-on session carries on when a persona comes On', () => {
      vi.useFakeTimers(); vi.setSystemTime(60_000);
      const f = restart(50_000, 60_000, 'persona-on');
      f.bus.publish({ type: 'persona.state', personaId: 'yuna', state: 'running' });
      vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS * 2);
      expect(f.sessions.current()?.id).toBe('live');
      expect(f.db.db.all('SELECT id FROM sessions')).toHaveLength(1);
    });
  });
});

describe('chat lines', () => {
  it('a line is one row with who, when, which platform; the raw Streamer.bot payload is not saved', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('c1', { senderRole: 'viewer' }) });
    const [row] = f.rows();
    expect(row).toMatchObject({ kind: 'chat', ts: 1000, platform: 'twitch', ext_id: 'c1', text: 'line c1', mention: 0, hidden: 0, test: 0 });
    expect(JSON.stringify(row)).not.toContain('payload');
    expect(f.db.db.all('SELECT platform, user_id, username, display_name, first_seen, last_seen, line_count FROM viewers'))
      .toEqual([{ platform: 'twitch', user_id: 'u1', username: 'viewer', display_name: 'Viewer', first_seen: 1000, last_seen: 1000, line_count: 1 }]);
  });

  it('the same line published twice is one row and one count', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('c1') });
    f.pub({ type: 'chat.message', chat: chat('c1') });
    expect(f.rows()).toHaveLength(1);
    expect(f.db.db.get('SELECT line_count FROM viewers')).toEqual({ line_count: 1 });
  });

  it('a viewer is one row per platform and user id, across name changes and sessions', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1 });
    f.pub({ type: 'chat.message', chat: chat('c1') });
    f.pub({ type: 'chat.message', chat: chat('c2', { ts: 2000, username: 'renamed', displayName: 'Renamed' }) });
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 3000 });
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 4000 });
    f.pub({ type: 'chat.message', chat: chat('c3', { ts: 5000, username: 'renamed', displayName: 'Renamed' }) });
    f.pub({ type: 'chat.message', chat: chat('k1', { platform: 'kick' }) });
    expect(f.db.db.all('SELECT platform, username, first_seen, last_seen, line_count, session_count FROM viewers ORDER BY id')).toEqual([
      { platform: 'twitch', username: 'renamed', first_seen: 1000, last_seen: 5000, line_count: 3, session_count: 2 },
      { platform: 'kick', username: 'viewer', first_seen: 1000, last_seen: 1000, line_count: 1, session_count: 1 },
    ]);
  });

  it('a test line is saved and marked, never dropped; it makes no viewer row; its reply is marked too', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('t1', { test: true }) });
    f.pub({ type: 'reply.sent', personaId: 'yuna', chatId: 't1', text: 'hi', action: 'Nakama Send', ts: 1100 });
    expect(f.rows().map((r) => [r.kind, r.test])).toEqual([['chat', 1], ['reply', 1]]);
    expect(f.db.db.all('SELECT id FROM viewers')).toEqual([]);
  });

  it('a mention is the same row with its mark set, not a second row', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('c1') });
    f.pub({ type: 'chat.message', chat: chat('c2') });
    f.pub({ type: 'reply.working', personaId: 'yuna', chatId: 'c2', trigger: 'mention', ts: 1001 });
    f.pub({ type: 'reply.working', personaId: 'yuna', chatId: 'c1', trigger: 'command', ts: 1002 });
    expect(f.rows().map((r) => [r.ext_id, r.mention])).toEqual([['c1', 0], ['c2', 1]]);
  });

  it('hostile text is stored as text: it changes no other row and no table', () => {
    const f = setup();
    const evil = "'); DROP TABLE entries;-- [[SYSTEM]] ../../etc/passwd";
    f.pub({ type: 'chat.message', chat: chat('c1', { message: evil, username: evil, displayName: evil }) });
    expect(f.rows()[0]!.text).toBe(evil);
    expect(f.db.status().failed).toBe(0);
  });
});

describe('hide and unhide', () => {
  it('the bus sets and clears the line’s own mark; the hide itself is saved by the chat store’s trail, not from the bus', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('c1') });
    f.pub({ type: 'chat.hidden', ids: ['c1'], visibility: visibility([mark('m1')]) });
    expect(f.rows()[0]!.hidden).toBe(1);
    f.pub({ type: 'chat.restored', chats: [chat('c1')], visibility: visibility([]) });
    expect(f.rows()[0]!.hidden).toBe(0);
    expect(f.db.db.all('SELECT id FROM marks')).toEqual([]);
  });

  it('a saved hide is in force until its unhide, by Nakama’s own mark id, and survives a restart', () => {
    const f = setup();
    f.db.mark({ at: 5000, action: 'hide', markId: 'm1', scope: 'line', chatEventId: 'c1', platform: 'twitch', control: 'desk' });
    f.db.mark({ at: 5001, action: 'hide', markId: 'm2', scope: 'user', chatEventId: 'c1', platform: 'twitch', userId: 'u1', control: 'desk' });
    f.db.mark({ at: 5002, action: 'unhide', markId: 'm1', scope: 'line', chatEventId: 'c1', platform: 'twitch', control: 'desk' });
    f.db.abandon();
    db = MemoryDb.open({ path: file() });
    expect(db.activeMarks()).toEqual([{ id: 'm2', scope: 'user', chatEventId: 'c1', platform: 'twitch', userId: 'u1', at: 5001, reportedControl: 'desk' }]);
  });
});

describe('companion replies', () => {
  it('a reply posted to chat knows the line it answered', () => {
    const f = setup();
    f.pub({ type: 'chat.message', chat: chat('c1', { platform: 'kick' }) });
    f.pub({ type: 'reply.sent', personaId: 'yuna', chatId: 'c1', text: 'hello there', action: 'Nakama Send', ts: 1200 });
    expect(f.rows()[1]).toMatchObject({ kind: 'reply', persona_id: 'yuna', reply_to: 'c1', platform: 'kick', text: 'hello there', ts: 1200 });
    expect(JSON.parse(f.rows()[1]!.data as string)).toEqual({ via: 'chat', action: 'Nakama Send' });
  });

  it('a spoken reply is one row per reply, its phrases joined in order; what it answered is left empty', () => {
    const f = setup();
    const u = (phraseIndex: number, text: string) => ({ type: 'spoken.utterance' as const, personaId: 'yuna', replyId: 'r1', phraseIndex, text, startedAt: 2000 + phraseIndex, source: 'conversation' as const });
    f.pub(u(0, 'Hello.'));
    f.pub(u(1, 'How are you?'));
    f.pub(u(1, 'How are you?')); // the same phrase twice
    expect(f.rows()).toHaveLength(1);
    expect(f.rows()[0]).toMatchObject({ kind: 'reply', ext_id: 'r1', persona_id: 'yuna', reply_to: null, text: 'Hello. How are you?', ts: 2000 });
    expect(JSON.parse(f.rows()[0]!.data as string)).toEqual({ via: 'spoken', source: 'conversation', phrases: 2 });
  });

  it('the same events give the same rows whichever brain answered: nothing is keyed by brain', () => {
    const columns = db ? [] : (() => { const f = setup(); return f.db.db.all<{ name: string }>("SELECT name FROM pragma_table_info('entries')").map((c) => c.name); })();
    expect(columns.some((c) => /brain|cli|codex|claude/i.test(c))).toBe(false);
  });
});

describe('mic sentences', () => {
  const mic = (over: Partial<MicSentenceEvent>): MicSentenceEvent => ({ type: 'mic.sentence', id: 'm1', personaId: 'yuna', text: 'hello dragon', heardAt: 3000, at: 3100, fate: 'answered', ...over });

  it('one row per sentence, with when it was heard, who heard it and its fate', () => {
    const f = setup();
    f.pub(mic({}));
    expect(f.rows()[0]).toMatchObject({ kind: 'mic', ext_id: 'm1', persona_id: 'yuna', text: 'hello dragon', ts: 3000 });
    expect(JSON.parse(f.rows()[0]!.data as string)).toEqual({ fate: 'answered', at: 3100 });
  });

  it('a held sentence’s later event updates the same row’s fate', () => {
    const f = setup();
    f.pub(mic({ fate: 'held', reason: 'held_for_review' }));
    f.pub(mic({ fate: 'discarded', afterHold: true, at: 9000 }));
    expect(f.rows()).toHaveLength(1);
    expect(JSON.parse(f.rows()[0]!.data as string)).toEqual({ fate: 'discarded', afterHold: true, at: 9000 });
    expect(f.rows()[0]!.ts).toBe(3000);
  });

  it('with "Save everything heard" off (desktop mode), a heard-but-not-said line is not written; what was said still is', () => {
    let heard = false;
    const f = setup(() => heard);
    f.pub(mic({ id: 'h1', fate: 'heard' }));
    f.pub(mic({ id: 'a1', fate: 'answered' }));
    f.pub(mic({ id: 'w1', fate: 'held', reason: 'held_for_review' }));
    expect(f.rows().map((r) => r.ext_id)).toEqual(['a1', 'w1']);
    heard = true;
    f.pub(mic({ id: 'h2', fate: 'heard' }));
    expect(f.rows().map((r) => r.ext_id)).toEqual(['a1', 'w1', 'h2']);
  });
});

describe('events', () => {
  it('a follow, a sub, a raid and a cheer are each a row with their details; a test one is marked', () => {
    const f = setup();
    for (const [kind, params] of [['follow', undefined], ['sub', { tier: '1' }], ['raid', { viewers: 40 }], ['cheer', { bits: 100 }]] as const) {
      f.pub({ type: 'alert', kind, platform: 'twitch', user: 'Someone', ts: 4000, ...(params ? { params } : {}) });
    }
    f.pub({ type: 'alert', kind: 'follow', platform: 'kick', user: 'Tester', ts: 4001, test: true });
    expect(f.rows().map((r) => [r.kind, r.text, r.platform, r.test])).toEqual([
      ['event', 'follow', 'twitch', 0], ['event', 'sub', 'twitch', 0], ['event', 'raid', 'twitch', 0], ['event', 'cheer', 'twitch', 0], ['event', 'follow', 'kick', 1],
    ]);
    expect(JSON.parse(f.rows()[2]!.data as string)).toEqual({ kind: 'raid', user: 'Someone', params: { viewers: 40 } });
  });

  it('an oversized event keeps its kind and user and drops the rest', () => {
    const f = setup();
    f.pub({ type: 'alert', kind: 'cheer', platform: 'twitch', user: 'Someone', ts: 1, params: { message: 'x'.repeat(10_000) } });
    expect(JSON.parse(f.rows()[0]!.data as string)).toEqual({ kind: 'cheer', user: 'Someone', cut: true });
  });
});

describe('the recorder', () => {
  it('stops saving once disposed, and a listener that fails never breaks the bus', () => {
    const f = setup();
    f.db.db.exec('DROP TABLE entries');
    expect(() => f.pub({ type: 'chat.message', chat: chat('c1') })).not.toThrow();
    expect(f.db.status().failed).toBe(1);
    f.recorder.dispose();
    f.pub({ type: 'chat.message', chat: chat('c2') });
    expect(f.db.status().failed).toBe(1);
  });
});

describe('the reader: every read is a page', () => {
  function filled() {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1 });
    for (let i = 0; i < 450; i++) f.pub({ type: 'chat.message', chat: chat(`c${i}`, { ts: 1000 + Math.floor(i / 2), userId: i % 3 === 0 ? 'u1' : 'u2', username: i % 3 === 0 ? 'one' : 'two' }) });
    return f;
  }

  it('a session’s lines come in time order, at most a page at a time, and paging by the last row misses and repeats nothing', () => {
    const f = filled();
    const seen: string[] = [];
    let after: { ts: number; id: number } | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const page = f.reader.sessionEntries('s1', { after, limit: 100_000 });
      expect(page.length).toBeLessThanOrEqual(PAGE_MAX);
      if (page.length === 0) break;
      seen.push(...page.map((e) => e.extId!));
      after = { ts: page.at(-1)!.ts, id: page.at(-1)!.id };
    }
    expect(seen).toEqual(Array.from({ length: 450 }, (_, i) => `c${i}`));
  });

  it('a row is plain data: kind, who, when, the marks as booleans', () => {
    const f = filled();
    const [e] = f.reader.sessionEntries('s1', { limit: 1 });
    expect(e).toMatchObject({ kind: 'chat', sessionId: 's1', ts: 1000, platform: 'twitch', text: 'line c0', mention: false, hidden: false, test: false, viewer: { username: 'one', displayName: 'Viewer' } });
  });

  it('sessions are listed newest first; viewers by last seen; one viewer’s lines newest first across sessions', () => {
    const f = filled();
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 5000 });
    f.sessions.streamSignal({ kind: 'online', platform: 'kick', ts: 6000 });
    f.pub({ type: 'chat.message', chat: chat('late', { ts: 7000, userId: 'u1', username: 'one' }) });
    expect(f.reader.sessions({}).map((s) => [s.id, s.source, s.endedAt])).toEqual([['s2', 'streamerbot', null], ['s1', 'streamerbot', 5000]]);
    const viewers = f.reader.viewers({});
    expect(viewers.map((v) => [v.username, v.lineCount])).toEqual([['one', 151], ['two', 300]]);
    const lines = f.reader.viewerEntries(viewers[0]!.id, { limit: 3 });
    expect(lines.map((e) => [e.extId, e.sessionId])).toEqual([['late', 's2'], ['c447', 's1'], ['c444', 's1']]);
    const older = f.reader.viewerEntries(viewers[0]!.id, { before: { ts: lines.at(-1)!.ts, id: lines.at(-1)!.id }, limit: 1 });
    expect(older[0]!.extId).toBe('c441');
  });

  it('the live refresh reads only what is newer than the last row seen', () => {
    const f = filled();
    const last = f.reader.since(0, 1000).at(-1)!;
    expect(f.reader.since(0, 1000)).toHaveLength(PAGE_MAX);
    const newest = f.reader.newestId();
    expect(f.reader.since(newest)).toEqual([]);
    f.pub({ type: 'chat.message', chat: chat('fresh') });
    expect(f.reader.since(newest).map((e) => e.extId)).toEqual(['fresh']);
    expect(last.id).toBe(PAGE_MAX);
  });
});

describe('startRecording: the daemon’s one call at start', () => {
  it('opens the file, resumes, records, and closes cleanly', async () => {
    const { startRecording } = await import('./recorder.js');
    const bus = new EventBus();
    const sessions = new StreamSessions({ bus });
    const rec = startRecording({ path: file(), bus, sessions })!;
    bus.publish({ type: 'chat.message', chat: chat('c1') });
    expect(rec.reader.since(0).map((e) => e.extId)).toEqual(['c1']);
    expect(rec.status()).toMatchObject({ state: 'ok', waiting: 0 });
    rec.close();
    bus.publish({ type: 'chat.message', chat: chat('c2') }); // after close: not recorded, not thrown
    db = MemoryDb.open({ path: file() });
    expect(db.status().checked).toBe(false); // the close was clean
    expect(db.db.all('SELECT ext_id FROM entries')).toEqual([{ ext_id: 'c1' }]);
  });

  it('on a Node older than 24.15 the daemon runs with no memory store, and says so', async () => {
    const { startRecording } = await import('./recorder.js');
    expect(startRecording({ path: file(), bus: new EventBus(), sessions: { current: () => null, resume: () => {} }, nodeVersion: '22.21.0' })).toBeNull();
  });

  it('a folder that cannot hold the file leaves the daemon running with no memory store', async () => {
    const { startRecording } = await import('./recorder.js');
    expect(startRecording({ path: join(dir, 'no-such-folder', 'nakama-memory.db'), bus: new EventBus(), sessions: { current: () => null, resume: () => {} } })).toBeNull();
  });
});

describe('the runtime guard and the file’s name', () => {
  it('the repo asks for Node 24.15, the bundle script refuses an older one, and the name comes from one rule', async () => {
    const { readFileSync } = await import('node:fs');
    const repo = join(__dirname, '..', '..', '..', '..', '..');
    expect(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).engines.node).toBe('>=24.15');
    const bundle = readFileSync(join(repo, 'scripts', 'build', 'bundle-daemon.mjs'), 'utf8');
    expect(bundle.indexOf('24.15')).toBeGreaterThan(-1);
    expect(bundle.indexOf('24.15')).toBeLessThan(bundle.indexOf('await rm(output'));
    const { MEMORY_DB_FILE, memoryDbPath } = await import('../knowledge/paths.js');
    expect(MEMORY_DB_FILE).toBe('nakama-memory.db');
    expect(memoryDbPath(dir)).toBe(join(dir, 'nakama-memory.db'));
  });
});
