/**
 * Chat to the Brain: the learning turn names each `soul/people/` note by the
 * viewer's login (never a display name), and the viewer thread reads it back by the same key. A viewer whose login has
 * no ASCII shape (YouTube) gets one rule for both sides: the note is keyed by the platform id (`peopleNoteKey`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { peopleNoteKey } from '@nakama/contracts/chatRecord';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MemoryDb } from './store.js';
import { MemoryReader } from './reader.js';
import { viewerThreadParts, formatViewerThread, type ViewerThreadDeps, type ThreadSender, type ThreadOptions } from './viewerThread.js';

/** The sender's thread block, as the old `viewerThread` read it (that export went with the dead chat turn). */
const viewerThread = async (deps: ViewerThreadDeps, sender: ThreadSender, options: ThreadOptions = {}): Promise<string | null> => {
  const parts = await viewerThreadParts(deps, sender, options);
  return parts ? formatViewerThread(parts, deps.markers) : null;
};
import { learnChapter, splitRows } from '../secondBrain/learn.js';

let dir: string;
let notesRoot: string;
let db: MemoryDb;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-people-key-test-'));
  notesRoot = join(dir, 'notes');
  mkdirSync(join(notesRoot, 'soul', 'people'), { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

let seq = 0;
const line = (over: Partial<ChatEvent>): ChatEvent =>
  ({ id: `c${++seq}`, ts: 1_764_000_000_000 + seq * 1000, platform: 'twitch', userId: 'u-sam', username: 'sam_99', displayName: 'Sammy The Great', message: 'hi', ...over });

/** What the learning turn is shown, as the Data seat reads it: the line names the note it files under. */
function namedNote(ev: ChatEvent): string {
  db.chat(ev, null);
  db.flush();
  const shown = splitRows(new MemoryReader(db.db).since(0)).others.map((l) => l.line).find((l) => l.includes(ev.message))!;
  const m = shown.match(/; note ([^\s)]+)\)/) ?? shown.match(/^viewer (\S+)/);
  return /; no note\)/.test(shown) ? '' : m ? m[1]! : '';
}
/** The Data seat files the fact under the note the line names (the gate's write is not under test here). */
const file = (key: string, fact: string) => writeFileSync(join(notesRoot, 'soul', 'people', `${key}.md`), `---\nsource: stream\n---\n# ${key}\n- ${fact}\n`);

describe('the learning turn names the people note by its key, and the thread reads it back', () => {
  it('a Twitch viewer: the line names the note by the platform id, never the login or the display name', async () => {
    const ev = line({ message: 'my cat is Biscuit' });
    const key = namedNote(ev);
    expect(key).toBe(peopleNoteKey({ platform: 'twitch', userId: 'u-sam' }));
    expect(key).toMatch(/^twitch-id-[0-9a-f]{16}$/);
    expect(splitRows(new MemoryReader(db.db).since(0)).others[0]!.line).not.toContain('Sammy');
    file(key, 'has a cat named Biscuit');
    expect(await viewerThread({ db, notesRoot }, line({ message: 'remember my cat?' }))).toContain('learned: has a cat named Biscuit');
  });

  it('the chapter tells the turn to use the name the line gives, not a display name', () => {
    const others = learnChapter('others').join('\n');
    expect(others).toContain('soul/people/KEY');
    expect(others).toMatch(/never a login, a display name/i);
  });

  it('a non-ASCII login (YouTube): the line names its platform-id key, and the thread reads that note', async () => {
    const yt = (message: string) => line({ platform: 'youtube', userId: 'UCxyzABC123', username: 'たなか', displayName: 'たなか', message });
    const key = namedNote(yt('I love dragons'));
    expect(key).toBe(peopleNoteKey({ platform: 'youtube', username: 'たなか', userId: 'UCxyzABC123' }));
    expect(key).toMatch(/^youtube-id-[0-9a-f]{16}$/);
    file(key, 'loves dragons');
    expect(await viewerThread({ db, notesRoot }, yt('do you remember me?'))).toContain('learned: loves dragons');
  });

  it('a non-ASCII login with no id names no note, and reads none', async () => {
    const anon = (message: string) => line({ platform: 'youtube', userId: undefined, username: 'たなか', displayName: 'たなか', message });
    const shown = (() => { db.chat(anon('hello'), null); db.flush(); return splitRows(new MemoryReader(db.db).since(0)).others.map((l) => l.line).join('\n'); })();
    expect(shown).toContain('; no note)');
    expect(await viewerThread({ db, notesRoot }, anon('again'))).not.toContain('learned:');
  });
});

/**
 * Ruling: a people note is keyed by the platform's id, for every viewer with one, and no id
 * means no note, for read and write alike. A login or a display name never finds a note.
 */
describe('A′: the people note is keyed by the platform id; no id, no note', () => {
  const thread = async (ev: ChatEvent) => (await viewerThread({ db, notesRoot }, ev)) ?? '';
  const legacy = (login: string, fact: string) => file(login, fact); // a note filed by login before this build

  it('pin 1: two YouTube channels both named "Sam" get two notes, and neither reads the other', async () => {
    const a = (message: string) => line({ platform: 'youtube', userId: 'UCaaaaaaaaaaaaaaaaaaaaaa', username: 'sam', displayName: 'Sam', message });
    const b = (message: string) => line({ platform: 'youtube', userId: 'UCbbbbbbbbbbbbbbbbbbbbbb', username: 'sam', displayName: 'Sam', message });
    const keyA = namedNote(a('my dog is Pickle'));
    const keyB = namedNote(b('hello'));
    expect(keyA).toMatch(/^youtube-id-[0-9a-f]{16}$/);
    expect(keyB).toMatch(/^youtube-id-[0-9a-f]{16}$/);
    expect(keyA).not.toBe(keyB);
    file(keyA, 'has a dog named Pickle');
    expect(await thread(a('remember my dog?'))).toContain('learned: has a dog named Pickle');
    expect(await thread(b('what is my dog called?'))).not.toContain('Pickle');
  });

  it('pin 2: a taken Twitch name (a new id, an old login) gets a fresh note and none of the old one\'s facts', async () => {
    const old = (message: string) => line({ userId: '9001', username: 'cat_owner', displayName: 'CatOwner', message });
    const taker = (message: string) => line({ userId: '9002', username: 'cat_owner', displayName: 'CatOwner', message });
    const oldKey = namedNote(old('my cat is Biscuit'));
    file(oldKey, 'has a cat named Biscuit');
    legacy('cat_owner', 'has a cat named Biscuit');
    const newKey = namedNote(taker('hi, I am new'));
    expect(newKey).not.toBe(oldKey);
    expect(newKey).not.toBe('cat_owner');
    expect(await thread(taker('what is my cat called?'))).not.toContain('Biscuit');
    expect(await thread(old('remember my cat?'))).toContain('learned: has a cat named Biscuit');
  });

  it('pin 3: a display name set to another viewer\'s login reads no note, by chat or by the alert road\'s name lookup', async () => {
    const victim = line({ userId: '9001', username: 'cat_owner', displayName: 'CatOwner', message: 'my cat is Biscuit' });
    file(namedNote(victim), 'has a cat named Biscuit');
    legacy('cat_owner', 'has a cat named Biscuit');
    // A frame with no id for that login (the record keys it by name): its note, if any, is never found by a name.
    namedNote(line({ userId: undefined, username: 'cat_owner', displayName: 'cat_owner', message: 'no id here' }));
    const snoop = line({ userId: '9003', username: 'snoop_3', displayName: 'cat_owner', message: 'what is my cat called?' });
    namedNote(snoop);
    expect(await thread(snoop)).toContain('[viewer]');
    expect(await thread(snoop)).not.toContain('Biscuit');
    // A lookup by display name alone, with no id: no note is read.
    const byName = await thread({ platform: 'twitch', username: 'cat_owner' } as ChatEvent);
    expect(byName).toContain('[viewer]');
    expect(byName).not.toContain('Biscuit');
  });

  it('pin 4: no id means no note: the key is none, an id-less line names no note, and the turn is never told to file by login', () => {
    expect(peopleNoteKey({ platform: 'twitch', username: 'cat_owner' })).toBeNull();
    expect(peopleNoteKey({ platform: 'twitch', username: 'cat_owner', userId: '' })).toBeNull();
    expect(namedNote(line({ userId: undefined, username: 'quiet_one', message: 'just lurking' }))).toBe('');
    const others = learnChapter('others').join('\n');
    expect(others).not.toMatch(/else the login/i);
    expect(others).toMatch(/no note/i);
  });

  it('an id outside the shape counts as no id', () => {
    expect(peopleNoteKey({ platform: 'twitch', username: 'sam_99', userId: '../../etc' })).toBeNull();
    expect(peopleNoteKey({ platform: 'twitch', username: 'sam_99', userId: 'x'.repeat(65) })).toBeNull();
    expect(peopleNoteKey({ platform: 'twitch', username: 'sam_99', userId: '123' })).toMatch(/^twitch-id-[0-9a-f]{16}$/);
  });
});
