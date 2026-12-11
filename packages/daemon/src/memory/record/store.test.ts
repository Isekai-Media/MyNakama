/**
 * record/engine + schema + store: the one SQLite file.
 * The engine is the only door to `node:sqlite`; the schema is topic modules with numbered migrations; the store is
 * the one writer, and it says plainly what happened to a locked, corrupt or newer file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIN_NODE, nodeSupportsStore, openDb } from './engine.js';
import { FORMAT, TOPICS, fileFormat, migrate, type Topic } from './schema.js';
import { MemoryDb } from './store.js';

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
const open: Array<{ close(): void }> = [];
const track = <T extends { close(): void }>(x: T): T => { open.push(x); return x; };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-record-test-')); });
afterEach(() => {
  for (const x of open.splice(0)) { try { x.close(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks(); vi.useRealTimers();
});
const file = () => join(dir, 'nakama-memory.db');
const chat = (id: string, over: Record<string, unknown> = {}) => ({
  id, ts: 1000, platform: 'twitch' as const, userId: 'u1', username: 'viewer', displayName: 'Viewer', message: `line ${id}`, ...over,
});

describe('the engine', () => {
  it('is the only file under src that names node:sqlite', () => {
    const src = join(__dirname, '..', '..');
    const hits = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && readFileSync(join(src, f), 'utf8').includes('node:sqlite'))
      .map((f) => f.replace(/\\/g, '/'));
    expect(hits).toEqual(['memory/record/engine.ts']);
  });

  it('runs on this Node, and refuses one older than 24.15', () => {
    expect(MIN_NODE).toEqual([24, 15]);
    expect(nodeSupportsStore()).toBe(true);
    expect(nodeSupportsStore('24.15.0')).toBe(true);
    expect(nodeSupportsStore('24.14.9')).toBe(false);
    expect(nodeSupportsStore('22.21.0')).toBe(false);
    expect(nodeSupportsStore('25.0.0')).toBe(true);
    expect(nodeSupportsStore('nonsense')).toBe(false);
  });

  it('opens a file, writes and reads with bound parameters', () => {
    const db = track(openDb(file()));
    db.exec('CREATE TABLE t(a TEXT, b INTEGER)');
    db.run('INSERT INTO t(a, b) VALUES (?, ?)', "x'); DROP TABLE t;--", 7);
    expect(db.all('SELECT a, b FROM t')).toEqual([{ a: "x'); DROP TABLE t;--", b: 7 }]);
    expect(db.get('SELECT b FROM t WHERE a = ?', 'nope')).toBeUndefined();
  });
});

describe('the schema', () => {
  it('a fresh file gets the four tables, the format number and one migration row per topic version', () => {
    const db = track(openDb(file()));
    expect(migrate(db, { path: file() })).toMatchObject({ applied: TOPICS.reduce((n, t) => n + t.migrations.length, 0) });
    const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['sessions', 'viewers', 'entries', 'marks', 'schema_migrations']));
    expect(fileFormat(db)).toBe(FORMAT);
    expect(migrate(db, { path: file() })).toMatchObject({ applied: 0 }); // idempotent
    expect(existsSync(dir) && readdirSync(dir).some((f) => f.includes('backup'))).toBe(false);
  });

  it('a new topic is one more module: it migrates beside the others and touches no existing table', () => {
    const db = track(openDb(file()));
    migrate(db, { path: file() });
    db.run("INSERT INTO sessions(id, started_at, source) VALUES ('s1', 1, 'persona-on')");
    const clips: Topic = { name: 'clips', migrations: ['CREATE TABLE clips(id INTEGER PRIMARY KEY, session_id TEXT, at INTEGER)'] };
    const r = migrate(db, { path: file(), topics: [...TOPICS, clips] });
    expect(r.applied).toBe(1);
    expect(db.all('SELECT id FROM sessions')).toEqual([{ id: 's1' }]);
    expect(db.all("SELECT topic, version FROM schema_migrations WHERE topic = 'clips'")).toEqual([{ topic: 'clips', version: 1 }]);
  });

  it('a file with rows is copied beside itself before a migration runs, and a failed migration changes nothing', () => {
    const db = track(openDb(file()));
    migrate(db, { path: file() });
    db.run("INSERT INTO sessions(id, started_at, source) VALUES ('s1', 1, 'persona-on')");
    const bad: Topic = { name: 'bad', migrations: ['CREATE TABLE ok_one(a)', 'THIS IS NOT SQL'] };
    expect(() => migrate(db, { path: file(), topics: [...TOPICS, bad] })).toThrow();
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'ok_one'")).toBeUndefined(); // one transaction
    const copies = readdirSync(dir).filter((f) => f.includes('.before-migration-'));
    expect(copies).toHaveLength(1);
    const copy = track(openDb(join(dir, copies[0]!), { readOnly: true }));
    expect(copy.all('SELECT id FROM sessions')).toEqual([{ id: 's1' }]);
  });
});

describe('the store', () => {
  it('opens in the chosen folder, saves a line, and the row is there after a close and a reopen', () => {
    const a = MemoryDb.open({ path: file() });
    expect(a.status()).toMatchObject({ state: 'ok', path: file(), waiting: 0, failed: 0 });
    a.startSession({ id: 's1', startedAt: 500, source: 'persona-on', platforms: [] });
    a.chat(chat('c1'), 's1');
    a.close();
    const b = track(MemoryDb.open({ path: file() }));
    expect(b.db.all('SELECT session_id, kind, text, ext_id FROM entries')).toEqual([{ session_id: 's1', kind: 'chat', text: 'line c1', ext_id: 'c1' }]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('a file newer than this Nakama opens read only, with a plain notice, and nothing is written to it', () => {
    const raw = openDb(file());
    migrate(raw, { path: file() });
    raw.exec(`PRAGMA user_version = ${FORMAT + 1}`);
    raw.close();
    const s = track(MemoryDb.open({ path: file() }));
    expect(s.status()).toMatchObject({ state: 'read-only' });
    expect(s.status().notice).toMatch(/newer/i);
    s.chat(chat('c1'), null);
    expect(s.db.all('SELECT id FROM entries')).toEqual([]);
    expect(s.status().skipped).toBe(1);
  });

  it('a corrupt file is set aside, never deleted, and a fresh one is started', () => {
    writeFileSync(file(), Buffer.alloc(8192, 0x41));
    const s = track(MemoryDb.open({ path: file(), now: () => Date.UTC(2026, 10, 12, 20, 0, 5) }));
    const st = s.status();
    expect(st.state).toBe('ok');
    expect(st.setAside).toMatch(/nakama-memory\.corrupt-20261112-200005\.db$/);
    expect(st.notice).toMatch(/set aside/i);
    expect(readFileSync(st.setAside!).subarray(0, 4).toString()).toBe('AAAA');
    s.chat(chat('c1'), null);
    expect(s.db.all('SELECT id FROM entries')).toHaveLength(1);
  });

  it('after an unclean close the integrity check runs; after a clean close it does not', () => {
    const a = MemoryDb.open({ path: file() });
    expect(a.status().checked).toBe(false); // a new file
    a.close();
    const b = MemoryDb.open({ path: file() });
    expect(b.status().checked).toBe(false);
    b.abandon(); // the daemon died: no clean-close mark
    const c = track(MemoryDb.open({ path: file() }));
    expect(c.status().checked).toBe(true);
    expect(c.status().state).toBe('ok');
  });

  describe('a locked file', () => {
    it('keeps the lines in a bounded queue, counted and logged without their text, and writes them in order once the lock is gone', () => {
      vi.useFakeTimers();
      const s = track(MemoryDb.open({ path: file(), busyTimeoutMs: 1, retryMs: 2000 }));
      const other = track(openDb(file(), { busyTimeoutMs: 1 }));
      other.exec('BEGIN IMMEDIATE');
      s.chat(chat('c1', { message: 'secret one' }), null);
      s.chat(chat('c2', { message: 'secret two' }), null);
      expect(s.status()).toMatchObject({ waiting: 2, failed: 0, state: 'ok' });
      expect(s.db.all('SELECT id FROM entries')).toEqual([]); // a read still works
      expect(JSON.stringify(log.warn.mock.calls)).not.toContain('secret');
      expect(log.warn).toHaveBeenCalled();
      vi.advanceTimersByTime(2000); // still locked
      expect(s.status().waiting).toBe(2);
      other.exec('COMMIT');
      vi.advanceTimersByTime(2000);
      expect(s.status().waiting).toBe(0);
      expect(s.db.all<{ ext_id: string }>('SELECT ext_id FROM entries ORDER BY id').map((r) => r.ext_id)).toEqual(['c1', 'c2']);
    });

    it('a full queue drops its oldest line and counts it', () => {
      vi.useFakeTimers();
      const s = track(MemoryDb.open({ path: file(), busyTimeoutMs: 1, queueMax: 3 }));
      const other = track(openDb(file(), { busyTimeoutMs: 1 }));
      other.exec('BEGIN IMMEDIATE');
      for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) s.chat(chat(id), null);
      expect(s.status()).toMatchObject({ waiting: 3, dropped: 2 });
      other.exec('COMMIT');
      s.flush();
      expect(s.db.all<{ ext_id: string }>('SELECT ext_id FROM entries ORDER BY id').map((r) => r.ext_id)).toEqual(['c3', 'c4', 'c5']);
    });

    it('close writes what it can and never hangs on a lock', () => {
      const s = MemoryDb.open({ path: file(), busyTimeoutMs: 1 });
      const other = track(openDb(file(), { busyTimeoutMs: 1 }));
      other.exec('BEGIN IMMEDIATE');
      s.chat(chat('c1'), null);
      expect(() => s.close()).not.toThrow();
    });
  });

  it('a write that fails for another reason is counted and logged, and the next write still works', () => {
    const s = track(MemoryDb.open({ path: file() }));
    s.db.exec('DROP TABLE marks');
    s.mark({ at: 1, action: 'hide', markId: 'm1', scope: 'line', chatEventId: 'c1', platform: 'twitch', control: 'desk' });
    expect(s.status()).toMatchObject({ failed: 1, waiting: 0 });
    s.chat(chat('c1'), null);
    expect(s.db.all('SELECT id FROM entries')).toHaveLength(1);
  });
});
