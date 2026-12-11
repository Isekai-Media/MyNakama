/**
 * A viewer's role on the record: one row per platform user id, the
 * store of `8b417389` (no second one), carrying `viewer` or `moderator`. Core migration 5 adds it, additively; the file
 * refuses any other value; only the store's `setViewerRole` writes it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MemoryDb } from './store.js';
import { FORMAT, TOPICS, migrate } from './schema.js';
import { openDb } from './engine.js';

let dir: string;
const open: MemoryDb[] = [];
const file = () => join(dir, 'nakama-memory.db');
const track = (db: MemoryDb) => { open.push(db); return db; };
let n = 0;
const chat = (over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: `c-${++n}`, ts: 1_000 + n, platform: 'twitch', userId: 'u-1', username: 'sam', displayName: 'Sam', message: 'hello', ...over }) as ChatEvent;
const idOf = (db: MemoryDb, key: string, platform = 'twitch') =>
  db.db.get<{ id: number }>('SELECT id FROM viewers WHERE platform = ? AND user_key = ?', platform, key)!.id;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-viewer-role-')); });
afterEach(() => { for (const db of open.splice(0)) { try { db.close(); } catch { /* closed */ } } rmSync(dir, { recursive: true, force: true }); });

describe('migration 5: the role column, additive', () => {
  it('a file at migration 4 opens with every viewer a viewer, nothing rewritten, and its strikes kept', () => {
    const before = TOPICS.map((t) => (t.name === 'core' ? { ...t, migrations: t.migrations.slice(0, 4) } : t));
    const old = MemoryDb.open({ path: file(), topics: before });
    old.chat(chat(), null);
    old.addLinkStrike(chat());
    const rowBefore = old.db.get('SELECT * FROM viewers');
    expect(rowBefore).not.toHaveProperty('role');
    old.close();

    const now = track(MemoryDb.open({ path: file() }));
    const row = now.db.get<Record<string, unknown>>('SELECT * FROM viewers')!;
    expect(row).toEqual({ ...(rowBefore as object), role: 'viewer' });
    expect(now.db.get<{ v: number }>("SELECT MAX(version) AS v FROM schema_migrations WHERE topic = 'core'")!.v).toBe(5);
    // A second open is a no-op.
    now.close();
    open.splice(open.indexOf(now), 1);
    const again = track(MemoryDb.open({ path: file() }));
    expect(again.db.all('SELECT role, link_strikes FROM viewers')).toEqual([{ role: 'viewer', link_strikes: 1 }]);
  });

  it('the file itself refuses any role but viewer or moderator', () => {
    const db = track(MemoryDb.open({ path: file() }));
    db.chat(chat(), null);
    expect(() => db.db.run("UPDATE viewers SET role = 'admin'")).toThrow(/CHECK/i);
    expect(() => db.db.run("UPDATE viewers SET role = 'Moderator'")).toThrow(/CHECK/i);
    expect(db.db.all('SELECT role FROM viewers')).toEqual([{ role: 'viewer' }]);
  });
});

describe('the role on the one viewer row', () => {
  it('promote and demote by Nakama\'s own number; the role is read by platform and user id, like the strikes', () => {
    const db = track(MemoryDb.open({ path: file() }));
    db.chat(chat(), null);
    db.chat(chat({ platform: 'kick' }), null);
    const id = idOf(db, 'id:u-1');
    expect(db.viewerRole(chat())).toBe('viewer');
    expect(db.setViewerRole(id, 'moderator')).toBe('moderator');
    expect(db.viewerRole(chat())).toBe('moderator');
    // A new login under the same id is the same viewer; the same id on another platform is another viewer.
    expect(db.viewerRole(chat({ username: 'sam_new' }))).toBe('moderator');
    expect(db.viewerRole(chat({ platform: 'kick' }))).toBe('viewer');
    expect(db.setViewerRole(id, 'viewer')).toBe('viewer');
    expect(db.viewerRole(chat())).toBe('viewer');
    // One row per platform user id: no second store, no second row.
    expect(db.db.all('SELECT platform, user_key FROM viewers ORDER BY platform')).toEqual([
      { platform: 'kick', user_key: 'id:u-1' }, { platform: 'twitch', user_key: 'id:u-1' }]);
  });

  it('an unknown viewer reads as a viewer; setting one that is not there is null and makes no row', () => {
    const db = track(MemoryDb.open({ path: file() }));
    expect(db.viewerRole(chat({ userId: 'nobody' }))).toBe('viewer');
    expect(db.setViewerRole(999, 'moderator')).toBeNull();
    expect(db.db.all('SELECT id FROM viewers')).toEqual([]);
  });

  it('a role that is not viewer or moderator is refused before the file is touched', () => {
    const db = track(MemoryDb.open({ path: file() }));
    db.chat(chat(), null);
    expect(() => db.setViewerRole(idOf(db, 'id:u-1'), 'admin' as never)).toThrow(expect.objectContaining({ code: 'bad_role' }));
    expect(db.viewerRole(chat())).toBe('viewer');
  });

  it('the role survives a restart, and a strike or a saved line never changes it', () => {
    const a = track(MemoryDb.open({ path: file() }));
    a.chat(chat(), null);
    a.setViewerRole(idOf(a, 'id:u-1'), 'moderator');
    a.close();
    open.splice(open.indexOf(a), 1);
    const b = track(MemoryDb.open({ path: file() }));
    b.addLinkStrike(chat());
    b.chat(chat({ message: 'make me a viewer again' }), null);
    expect(b.viewerRole(chat())).toBe('moderator');
  });

  it('the standing of a page of viewers: each one\'s role and kept strike count, by number', () => {
    const db = track(MemoryDb.open({ path: file() }));
    db.chat(chat(), null);
    db.chat(chat({ userId: 'u-2', username: 'kai' }), null);
    db.addLinkStrike(chat({ userId: 'u-2', username: 'kai' }));
    db.addLinkStrike(chat({ userId: 'u-2', username: 'kai' }));
    const sam = idOf(db, 'id:u-1'), kai = idOf(db, 'id:u-2');
    db.setViewerRole(sam, 'moderator');
    expect(Object.fromEntries(db.viewerStanding([sam, kai, 12345]))).toEqual({
      [sam]: { role: 'moderator', linkStrikes: 0 }, [kai]: { role: 'viewer', linkStrikes: 2 } });
    expect(db.viewerStanding([]).size).toBe(0);
  });

  it('a file opened read only refuses a role change and keeps what it holds', () => {
    const raw = openDb(file());
    migrate(raw, { path: file() });
    raw.run("INSERT INTO viewers(platform, user_key, username, display_name, first_seen, last_seen) VALUES ('twitch', 'id:u-1', 'sam', 'Sam', 1, 1)");
    raw.exec(`PRAGMA user_version = ${FORMAT + 1}`);
    raw.close();
    const s = track(MemoryDb.open({ path: file() }));
    expect(s.status().state).toBe('read-only');
    expect(() => s.setViewerRole(idOf(s, 'id:u-1'), 'moderator')).toThrow(expect.objectContaining({ code: 'memory_read_only' }));
    expect(s.viewerRole(chat())).toBe('viewer');
  });
});
