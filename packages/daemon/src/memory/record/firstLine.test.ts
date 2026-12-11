/**
 * A viewer's first line on the channel: the record answers "is this line
 * the first this platform user id ever sent here", once per viewer, ever. The viewer row is the "seen before" record
 * (ruling): a row that is there, or an old note waiting for its viewer, is seen; a file that
 * is read only answers no. With the saving switch off the recorder writes no row, so the answer makes one (who and
 * when, no words), as a link strike does.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MemoryDb } from './store.js';
import { FORMAT, migrate } from './schema.js';
import { openDb } from './engine.js';
import { viewerKeyOf } from '../knowledge/paths.js';

let dir: string;
const open: MemoryDb[] = [];
const file = () => join(dir, 'nakama-memory.db');
const track = (db: MemoryDb) => { open.push(db); return db; };
let n = 0;
const chat = (over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: `c-${++n}`, ts: 1_000 + n, platform: 'twitch', userId: 'u-1', username: 'sam', displayName: 'Sam', message: 'hello there', ...over }) as ChatEvent;
/** What the recorder does for a line (saving on), then the question the dispatcher asks of the same line. */
const said = (db: MemoryDb, ev: ChatEvent): boolean => { db.chat(ev, null); return db.firstLine(ev); };

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-first-line-')); });
afterEach(() => { for (const db of open.splice(0)) { try { db.close(); } catch { /* closed */ } } rmSync(dir, { recursive: true, force: true }); });

describe('the first line a viewer ever sends here', () => {
  it('is first once: the line that made the viewer row; the next line, and the same line asked again, are not', () => {
    const db = track(MemoryDb.open({ path: file() }));
    const first = chat();
    expect(said(db, first)).toBe(true);
    expect(db.firstLine(first)).toBe(false);
    expect(said(db, chat({ message: 'second' }))).toBe(false);
  });

  it('a name change is not a new viewer (the platform user id is); the same id on another platform is', () => {
    const db = track(MemoryDb.open({ path: file() }));
    expect(said(db, chat())).toBe(true);
    expect(said(db, chat({ username: 'sam_renamed', displayName: 'SamRenamed' }))).toBe(false);
    expect(said(db, chat({ platform: 'kick' }))).toBe(true);
  });

  it('a viewer whose row another line made (a link line the dispatcher never asked about) is seen', () => {
    const db = track(MemoryDb.open({ path: file() }));
    db.chat(chat({ message: '[link refused]' }), null);
    expect(said(db, chat({ message: 'hi' }))).toBe(false);
  });

  it('a viewer already on the record before this build, or after a restart, is seen: the answer is the row, not the run', () => {
    const a = track(MemoryDb.open({ path: file() }));
    a.chat(chat(), null);
    a.close();
    open.splice(open.indexOf(a), 1);
    const b = track(MemoryDb.open({ path: file() }));
    expect(said(b, chat({ message: 'back again' }))).toBe(false);
  });

  it('a viewer with an old note still waiting for them counts as seen', () => {
    const db = track(MemoryDb.open({ path: file() }));
    db.importViewers([{ platform: 'twitch', key: viewerKeyOf('sam', 'u-1'), username: 'sam', displayName: 'Sam', firstSeen: 10, lastSeen: 20, lines: 4, notes: null }]);
    // Saving off: no row, and the note is still unclaimed when the question is asked.
    expect(db.firstLine(chat())).toBe(false);
    expect(db.db.all('SELECT id FROM viewers')).toEqual([]);
  });

  it('with the saving switch off the answer makes the row itself (no words), so it is first once, ever', () => {
    const db = track(MemoryDb.open({ path: file() }));
    const first = chat();
    expect(db.firstLine(first)).toBe(true);
    expect(db.db.all('SELECT platform, user_key, username, display_name, line_count, link_strikes, role FROM viewers')).toEqual([
      { platform: 'twitch', user_key: 'id:u-1', username: 'sam', display_name: 'Sam', line_count: 0, link_strikes: 0, role: 'viewer' }]);
    expect(db.db.all("SELECT id FROM entries WHERE kind = 'chat'")).toEqual([]);
    expect(db.firstLine(chat({ message: 'again' }))).toBe(false);
    // Saving turned back on: the line lands on the same row.
    db.chat(chat({ message: 'now saved' }), null);
    expect(db.db.all('SELECT line_count FROM viewers')).toEqual([{ line_count: 1 }]);
  });

  it('a test line is never first, and makes no row', () => {
    const db = track(MemoryDb.open({ path: file() }));
    expect(said(db, chat({ test: true }))).toBe(false);
    expect(db.firstLine(chat({ test: true }))).toBe(false);
    expect(db.db.all('SELECT id FROM viewers')).toEqual([]);
  });

  it('a file opened read only answers no for everyone, and keeps what it holds', () => {
    const raw = openDb(file());
    migrate(raw, { path: file() });
    raw.exec(`PRAGMA user_version = ${FORMAT + 1}`);
    raw.close();
    const db = track(MemoryDb.open({ path: file() }));
    expect(db.status().state).toBe('read-only');
    expect(db.firstLine(chat())).toBe(false);
    expect(db.db.all('SELECT id FROM viewers')).toEqual([]);
  });
});
