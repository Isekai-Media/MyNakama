/**
 * The memory review's findings 2, 5 and 6. Each `describe` is one finding's concrete sequence,
 * written red before its source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { EventBus } from '../../core/eventBus.js';
import { ChatStore, type VisibilityAudit } from '../../stream/chat/store.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import { viewerKeyOf } from '../knowledge/paths.js';
import { openDb } from './engine.js';
import { TOPICS } from './schema.js';
import * as storeModule from './store.js';
import { MemoryDb, type LegacyViewerNote } from './store.js';
import { MarkKeeper } from './moderationMarks.js';
import { startRecording } from './recorder.js';
import { StreamSessions } from './session.js';

let dir: string;
const closers: Array<() => void> = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-f2-test-')); });
afterEach(() => {
  for (const c of closers.splice(0).reverse()) { try { c(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks();
});
const file = () => join(dir, 'nakama-memory.db');
const marksFile = () => join(dir, 'private', 'moderation-marks.json');
const line = (id: string, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id, ts: 1000, platform: 'twitch', userId: 'u1', username: 'viewer', displayName: 'Viewer', message: `line ${id}`, ...over });

describe('finding 2: a moderation mark keeps its order across the fallback file and SQLite', () => {
  function setup() {
    const rec = startRecording({ path: file(), bus: new EventBus(), sessions: new StreamSessions({ bus: new EventBus() }), busyTimeoutMs: 1 })!;
    closers.push(() => rec.close());
    const other = openDb(file(), { busyTimeoutMs: 1 });
    let locked = false;
    const lock = () => { other.exec('BEGIN IMMEDIATE'); locked = true; };
    const release = () => { if (locked) other.exec('COMMIT'); locked = false; };
    closers.push(() => { release(); other.close(); });
    const keeper = () => new MarkKeeper({ file: marksFile(), recording: rec });
    const desk = () => {
      const k = keeper();
      const store = new ChatStore({ onAccepted: (e, h) => rec.saveChat(e, h), audit: (r) => k.save(r) });
      store.restoreMarks(k.restore());
      return store;
    };
    const rows = () => { const look = openDb(file(), { readOnly: true }); try { return look.all<{ action: string; mark_id: string }>('SELECT action, mark_id FROM marks ORDER BY id'); } finally { look.close(); } };
    return { rec, lock, release, keeper, desk, rows };
  }
  const aside = (): VisibilityAudit[] => JSON.parse(readFileSync(marksFile(), 'utf8')) as VisibilityAudit[];
  const op = (action: 'hide' | 'unhide', markId: string, revision: number, over: Partial<VisibilityAudit> = {}): VisibilityAudit =>
    ({ at: 1000 + revision, session: 'desk-1', revision, action, markId, scope: 'line', chatEventId: `c-${markId}`, platform: 'twitch', reportedControl: 'desk', ...over });
  const ids = (marks: Array<{ id: string }>) => marks.map((m) => m.id).sort();

  it('a hide kept aside under a lock, then its unhide written to the file: the line is visible after the restart', async () => {
    const f = setup();
    const a = f.desk();
    a.push(line('a'));
    f.lock();
    expect(await a.hide('a', 'line')).not.toHaveProperty('persisted'); // kept, aside
    expect(aside()).toHaveLength(1);
    f.release();
    expect(await a.unhide(a.visibility().marks[0]!.id)).not.toHaveProperty('persisted'); // kept, in the file
    expect(aside()).toHaveLength(1); // the older hide is still aside

    const b = f.desk(); // restart
    expect(b.visibility().marks).toEqual([]);
    expect(f.rec.activeMarks()).toEqual([]);
    b.push(line('a2'));
    expect(b.recent().map((e) => e.id)).toEqual(['a2']);
  });

  it('the reverse: an unhide kept aside, then a later hide of the same mark written to the file: it is hidden after the restart', () => {
    const f = setup();
    const k = f.keeper();
    expect(k.save(op('hide', 'M', 1))).toBe(true); // in the file
    f.lock();
    expect(k.save(op('unhide', 'M', 2))).toBe(true); // aside
    f.release();
    expect(k.save(op('hide', 'M', 3))).toBe(true); // in the file, after the unhide that is still aside
    expect(aside().map((r) => r.revision)).toEqual([2]);

    expect(ids(f.keeper().restore())).toEqual(['M']);
    expect(ids(f.rec.activeMarks())).toEqual(['M']);
  });

  it('order is what the operation carries: the records reach the file in the wrong order and the newest still decides', () => {
    const f = setup();
    const k = f.keeper();
    // A later session's unhide is written first; the earlier session's hide arrives after it.
    expect(k.save(op('unhide', 'M', 1, { session: 'desk-2', at: 9000 }))).toBe(true);
    expect(k.save(op('hide', 'M', 7, { session: 'desk-1', at: 5000 }))).toBe(true);
    expect(f.rec.activeMarks()).toEqual([]);
    // Within one session the revision decides, whatever the clock said.
    expect(k.save(op('unhide', 'N', 2, { at: 100 }))).toBe(true);
    expect(k.save(op('hide', 'N', 1, { at: 200 }))).toBe(true);
    expect(f.rec.activeMarks()).toEqual([]);
  });

  it('replaying the fallback file a second time changes nothing', () => {
    const f = setup();
    const k = f.keeper();
    f.lock();
    k.save(op('hide', 'A', 1));
    k.save(op('hide', 'B', 2));
    f.release();
    k.save(op('unhide', 'A', 3)); // in the file
    const kept = readFileSync(marksFile(), 'utf8');
    expect(aside()).toHaveLength(2);

    const first = ids(f.keeper().restore());
    expect(first).toEqual(['B']);
    expect(aside()).toEqual([]);
    const rowsAfterFirst = f.rows();
    expect(rowsAfterFirst).toHaveLength(3);

    writeFileSync(marksFile(), kept, 'utf8'); // the same records again, as when the file could not be rewritten
    expect(ids(f.keeper().restore())).toEqual(first);
    expect(ids(f.rec.activeMarks())).toEqual(first);
    expect(f.rows()).toEqual(rowsAfterFirst);
    expect(aside()).toEqual([]);
  });

  it('a record the file still refuses at the restart is weighed against the file by the same order', () => {
    const f = setup();
    const k = f.keeper();
    f.lock();
    k.save(op('hide', 'M', 1)); // aside
    k.save(op('hide', 'K', 2)); // aside, never unhidden
    f.release();
    k.save(op('unhide', 'M', 3)); // in the file
    f.lock(); // the restart finds the file locked again
    expect(ids(f.keeper().restore())).toEqual(['K']);
    expect(aside()).toHaveLength(2); // nothing was lost
    f.release();
    expect(ids(f.keeper().restore())).toEqual(['K']);
  });

  it('a file from before the order was carried: its rows keep the order they were written in, and a new operation is weighed by its time', () => {
    const before = TOPICS.map((t) => (t.name === 'core' ? { ...t, migrations: t.migrations.slice(0, 1) } : t));
    const old = MemoryDb.open({ path: file(), topics: before });
    const insert = (at: number, action: string, markId: string) => old.db.run(
      "INSERT INTO marks(at, action, mark_id, scope, chat_event_id, platform, user_id, control) VALUES (?, ?, ?, 'line', 'c', 'twitch', NULL, 'desk')", at, action, markId);
    insert(10, 'hide', 'M'); insert(20, 'unhide', 'M'); insert(30, 'hide', 'K'); insert(30, 'hide', 'J'); insert(30, 'unhide', 'J');
    old.close();

    const now = MemoryDb.open({ path: file() });
    closers.push(() => now.close());
    expect(ids(now.activeMarks())).toEqual(['K']);
    expect(now.markNow({ at: 40, action: 'unhide', markId: 'K', scope: 'line', chatEventId: 'c', platform: 'twitch', control: 'desk', session: 'desk-9', revision: 1 })).toBe(true);
    expect(now.activeMarks()).toEqual([]);
  });

  it('saving off: the fallback file alone keeps the order its records carry', () => {
    const off = () => new MarkKeeper({ file: marksFile(), recording: null });
    off().save(op('hide', 'M', 1));
    off().save(op('unhide', 'M', 2));
    off().save(op('hide', 'M', 3));
    off().save(op('hide', 'Z', 4));
    off().save(op('unhide', 'Z', 5));
    expect(ids(off().restore())).toEqual(['M']);
  });
});

describe('finding 6: the store’s limits are named', () => {
  const limits = storeModule as unknown as { VIEWER_IMPORT_PAGE: number; VIEWER_RECALL_MAX_LINES: number; DROP_LOG_EVERY: number };
  const open = (over: Partial<Parameters<typeof MemoryDb.open>[0]> = {}) => { const d = MemoryDb.open({ path: file(), ...over }); closers.push(() => d.close()); return d; };

  it('the three limits are exported numbers', () => {
    expect(limits.VIEWER_IMPORT_PAGE).toBeGreaterThan(0);
    expect(limits.VIEWER_RECALL_MAX_LINES).toBeGreaterThan(0);
    expect(limits.DROP_LOG_EVERY).toBeGreaterThan(0);
  });

  it('the viewer import pages through more than one full page and stops only on a short page', () => {
    const page = limits.VIEWER_IMPORT_PAGE;
    expect(page).toBeGreaterThan(0);
    const count = page * 2 + 3; // two full pages and a short one
    const d = open();
    for (let i = 0; i < count; i++) d.chat(line(`c${i}`, { userId: `u${i}`, username: `viewer${i}` }), null);
    expect(d.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM viewers')?.n).toBe(count);
    const notes: LegacyViewerNote[] = Array.from({ length: count }, (_, i) => ({
      platform: 'twitch', key: viewerKeyOf(`viewer${i}`, `u${i}`), username: `viewer${i}`, displayName: `Viewer ${i}`, firstSeen: 1, lastSeen: 2, lines: 4, notes: null,
    }));
    expect(d.importViewers(notes)).toBe(count);
    expect(d.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM legacy_viewer_notes WHERE claimed_by IS NOT NULL')?.n).toBe(count);
    expect(d.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM viewers WHERE first_seen = 1 AND line_count = 5')?.n).toBe(count);
  });

  it('a recall never returns more lines than the ceiling, whatever was asked', () => {
    const max = limits.VIEWER_RECALL_MAX_LINES;
    expect(max).toBeGreaterThan(0);
    const d = open();
    for (let i = 0; i < max + 5; i++) d.chat(line(`c${i}`, { ts: 1000 + i }), null);
    expect(d.viewerWithRecent('twitch', 'id:u1', max + 500)!.lines).toHaveLength(max);
    expect(d.viewerWithRecent('twitch', 'id:u1', 0)!.lines).toHaveLength(1);
  });

  it('a full queue logs its first drop and then one line per cadence', () => {
    const every = limits.DROP_LOG_EVERY;
    expect(every).toBeGreaterThan(1);
    const d = open({ busyTimeoutMs: 1, queueMax: 1, retryMs: 60_000 });
    const other = openDb(file(), { busyTimeoutMs: 1 });
    other.exec('BEGIN IMMEDIATE');
    closers.push(() => { other.exec('COMMIT'); other.close(); });
    for (let i = 0; i < every + 2; i++) d.event({ kind: 'follow', user: 'someone', platform: 'twitch', ts: i } as never, null);
    expect(d.status().dropped).toBe(every + 1);
    const dropLogs = log.warn.mock.calls.filter((c) => typeof c[1] === 'string' && c[1].includes('oldest waiting line was dropped')).map((c) => (c[0] as { dropped: number }).dropped);
    expect(dropLogs).toEqual([1, every]);
  });
});

describe('finding 5: a chat id with no platform links only to a unique match', () => {
  const open = () => { const d = MemoryDb.open({ path: file() }); closers.push(() => d.close()); return d; };
  const said = (replyId: string) => ({ personaId: 'p1', replyId, phraseIndex: 0, text: 'an answer', startedAt: 2000, source: 'chat' }) as never;
  const rows = (d: MemoryDb) => d.db.all<{ kind: string; platform: string | null; reply_to: string | null; mention: number; hidden: number; test: number; ext_id: string | null }>(
    'SELECT kind, platform, reply_to, mention, hidden, test, ext_id FROM entries ORDER BY id');
  const twoPlatforms = () => {
    const d = open();
    d.chat(line('X', { platform: 'twitch', userId: 't1', test: true }), null);
    d.chat(line('X', { platform: 'kick', userId: 'k1' }), null);
    return d;
  };

  it('Twitch line X, then Kick line X, then a draft naming X with no platform: nothing is linked', () => {
    const d = twoPlatforms();
    d.linkChatReply('r1', 'X', undefined, 1100);
    d.spoken(said('r1'), null);
    d.chatReply({ ts: 1200, personaId: 'p1', chatId: 'X', text: 'posted', action: 'Send' }, null);
    d.setMention('X');
    d.setHidden([{ id: 'X' }], true);
    const all = rows(d);
    expect(all.filter((r) => r.kind === 'chat').map((r) => [r.platform, r.mention, r.hidden])).toEqual([['twitch', 0, 0], ['kick', 0, 0]]);
    expect(all.filter((r) => r.kind === 'reply').map((r) => [r.platform, r.reply_to, r.test])).toEqual([[null, null, 0], [null, null, 0]]);
    expect(d.status().bareIdLookups).toBe(4); // counted, as the fallback was
    expect(d.status().failed).toBe(0);
  });

  it('a single line X: a draft with no platform is linked to it', () => {
    const d = open();
    d.chat(line('X', { platform: 'kick', userId: 'k1', test: true }), null);
    d.chat(line('Y', { platform: 'twitch', userId: 't1' }), null);
    d.linkChatReply('r1', 'X', undefined, 1100);
    d.spoken(said('r1'), null);
    d.chatReply({ ts: 1200, personaId: 'p1', chatId: 'X', text: 'posted', action: 'Send' }, null);
    d.setMention('X');
    d.setHidden([{ id: 'X' }], true);
    const all = rows(d);
    expect(all.filter((r) => r.kind === 'chat').map((r) => [r.ext_id, r.mention, r.hidden])).toEqual([['X', 1, 1], ['Y', 0, 0]]);
    expect(all.filter((r) => r.kind === 'reply').map((r) => [r.platform, r.reply_to, r.test])).toEqual([['kick', 'X', 1], ['kick', 'X', 1]]);
    expect(d.status().bareIdLookups).toBe(4);
  });

  it('a bare id that matches no line at all links nothing', () => {
    const d = open();
    d.linkChatReply('r1', 'gone', undefined, 1100);
    d.spoken(said('r1'), null);
    expect(rows(d).map((r) => [r.platform, r.reply_to])).toEqual([[null, null]]);
  });

  it('with the platform given, nothing changes: the named platform’s line is the one linked', () => {
    const d = twoPlatforms();
    d.linkChatReply('r1', 'X', 'twitch', 1100);
    d.spoken(said('r1'), null);
    d.chatReply({ ts: 1200, personaId: 'p1', chatId: 'X', platform: 'kick', text: 'posted', action: 'Send' }, null);
    d.setMention('X', 'twitch');
    d.setHidden([{ id: 'X', platform: 'kick' }], true);
    const all = rows(d);
    expect(all.filter((r) => r.kind === 'chat').map((r) => [r.platform, r.mention, r.hidden])).toEqual([['twitch', 1, 0], ['kick', 0, 1]]);
    expect(all.filter((r) => r.kind === 'reply').map((r) => [r.platform, r.reply_to, r.test])).toEqual([['twitch', 'X', 1], ['kick', 'X', 0]]);
    expect(d.status().bareIdLookups).toBe(0);
  });
});
