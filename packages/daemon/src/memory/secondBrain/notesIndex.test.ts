/**
 * The notes index, the default pillars, the gate and the reset (build points 4, 5 and 6).
 * Real files in a temp folder and a real `nakama-memory.db`: nothing here is mocked but the logger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PILLARS, PILLARS_FILE, RESET_CONFIRM, type NoteRoot } from '@nakama/contracts/secondBrain';
import { DAEMON_TABLES } from '../record/schema.js';
import { MemoryDb } from '../record/store.js';
import { NotesGate } from './gate.js';
import { NotesIndex, parseNote } from './notesIndex.js';
import { readPillars, settlePillars } from './pillars.js';
import { resetSecondBrain } from './reset.js';

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'memories', 'notes'), notebook: join(dir, 'memories', 'notebook') });
const put = (root: NoteRoot, rel: string, text: string): void => {
  const path = join(roots()[root], ...rel.split('/'));
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
};
const index = (over: { fts?: boolean; store?: () => MemoryDb | null } = {}): NotesIndex => new NotesIndex({ store: over.store ?? (() => db), roots, ...(over.fts === false ? { fts: false } : {}) });
const refusals: Array<Record<string, unknown>> = [];
const gate = (ix: NotesIndex): NotesGate => new NotesGate({ roots, index: ix, log: (fields) => { if (fields.evt === 'secondbrain.op-refused') refusals.push(fields); } });
const chat = (id: string, text: string) => ({ id, ts: 1000, platform: 'twitch' as const, userId: 'u1', username: 'viewer', displayName: 'Viewer', message: text });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-second-brain-test-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  refusals.length = 0;
});
afterEach(() => {
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

const CHESS = `---
title: Chess openings
kind: note
pillars:
  mind: 0.8
  soul: 0.2
tags: [chess, games]
session: s-42
viewers: [Kappa_Fan]
updated: 2026-11-24T10:00:00.000Z
---
# Chess openings

The Sicilian came up twice on stream. See [[mind/games/go]].
`;

describe('point 6: the three default pillars on a fresh install', () => {
  it('makes Mind, Body and Soul, each a folder with its own page, and Pillars.md', async () => {
    const pages = await settlePillars(roots().notes);
    expect(pages).toEqual(['mind/mind.md', 'body/body.md', 'soul/soul.md']);
    for (const p of DEFAULT_PILLARS) expect(existsSync(join(roots().notes, p.id, `${p.id}.md`))).toBe(true);
    expect((await readPillars(roots().notes)).map((p) => p.title)).toEqual(['Mind', 'Body', 'Soul']);
    expect(readFileSync(join(roots().notes, PILLARS_FILE), 'utf8')).toContain('- [[mind/mind]] Mind');
  });

  it('puts nothing back once Pillars.md is there: a pillar the user removed stays removed', async () => {
    await settlePillars(roots().notes);
    rmSync(join(roots().notes, 'body'), { recursive: true });
    expect(await settlePillars(roots().notes)).toEqual([]);
    expect((await readPillars(roots().notes)).map((p) => p.id)).toEqual(['mind', 'soul']);
    expect(existsSync(join(roots().notes, 'body'))).toBe(false);
  });
});

describe('point 4: the notes index in nakama-memory.db', () => {
  it('reads a note into rows: path, pillar, pillars weights, thread, links and dates', async () => {
    await settlePillars(roots().notes);
    put('notes', 'mind/games/chess.md', CHESS);
    const ix = index();
    expect(await ix.indexFile('notes', 'mind/games/chess.md')).toBe('indexed');
    expect(ix.get('notes', 'mind/games/chess.md')).toMatchObject({
      root: 'notes', path: 'mind/games/chess.md', title: 'Chess openings', pillar: 'mind', thread: 'games',
      pillars: { mind: 0.8, soul: 0.2 }, tags: ['chess', 'games'], updated: '2026-11-24T10:00:00.000Z', protected: false,
    });
    expect(ix.query({ q: 'links', kind: 'note', target: 'mind/games/go.md' }).map((n) => n.path)).toEqual(['mind/games/chess.md']);
    expect(ix.query({ q: 'links', kind: 'session', target: 's-42' })).toHaveLength(1);
    expect(ix.query({ q: 'links', kind: 'viewer', target: 'kappa_fan' })).toHaveLength(1);
    expect(ix.query({ q: 'pillar', pillar: 'soul' }).map((n) => n.path)).toEqual(['mind/games/chess.md']);
    expect(ix.query({ q: 'pillar', pillar: 'mind', thread: 'games' })).toHaveLength(1);
  });

  it('finds a note by its words with FTS5, and with the plain fallback when there is no FTS5', async () => {
    put('notes', 'mind/games/chess.md', CHESS);
    put('notebook', 'shopping.md', '# Shopping\n\nOat milk and a Sicilian lemon.\n');
    const ix = index();
    await ix.rebuild();
    expect(ix.fts()).toBe(true);
    expect(ix.query({ q: 'search', words: 'sicilian' }).map((n) => `${n.root}/${n.path}`).sort()).toEqual(['notebook/shopping.md', 'notes/mind/games/chess.md']);
    expect(ix.query({ q: 'search', words: 'sicilian stream' }).map((n) => n.path)).toEqual(['mind/games/chess.md']);
    expect(ix.query({ q: 'search', words: '"; DROP TABLE notes; --' })).toEqual([]);
    db.close();
    db = MemoryDb.open({ path: join(dir, 'plain.db') });
    const plain = index({ fts: false });
    await plain.rebuild();
    expect(plain.fts()).toBe(false);
    expect(plain.query({ q: 'search', words: 'sicilian stream' }).map((n) => n.path)).toEqual(['mind/games/chess.md']);
  });

  it('is rebuilt from the Markdown files alone: a fresh memory file gets the same rows', async () => {
    await settlePillars(roots().notes);
    put('notes', 'mind/games/chess.md', CHESS);
    put('notes', 'soul/goals.md', '---\nprotected: true\n---\n# Goals\n\nStream three days a week.\n');
    put('notebook', 'ideas/overlay.md', '# Overlay\n\nA dragon on the camera frame.\n');
    put('notes', 'Index.md', '# Memories\n');
    put('notes', '.obsidian/app.md', '# never a note\n');
    const first = index();
    expect(await first.rebuild()).toMatchObject({ files: 7, indexed: 7, removed: 0, fts: true });
    const rows = (d: MemoryDb) => ({
      notes: d.db.all('SELECT root, path, title, kind, pillar, thread, tags, created, updated, protected, bytes, hash FROM notes ORDER BY root, path'),
      pillars: d.db.all('SELECT n.path, p.pillar, p.weight FROM note_pillars p JOIN notes n ON n.id = p.note_id ORDER BY n.path, p.pillar'),
      links: d.db.all('SELECT n.path, l.kind, l.target FROM note_links l JOIN notes n ON n.id = l.note_id ORDER BY n.path, l.kind, l.target'),
      groups: d.db.all('SELECT id, title, position, is_default FROM pillars ORDER BY position'),
      threads: d.db.all('SELECT pillar, slug, title FROM threads ORDER BY pillar, slug'),
    });
    const before = rows(db);
    expect(before.notes).toHaveLength(7);
    expect(before.threads).toEqual([{ pillar: 'mind', slug: 'games', title: 'Games' }]);
    // The index is thrown away with its file; the Markdown is all that is left.
    db.close();
    db = MemoryDb.open({ path: join(dir, 'rebuilt.db') });
    expect(db.db.all('SELECT 1 AS x FROM notes')).toEqual([]);
    const second = index();
    expect(await second.rebuild()).toMatchObject({ files: 7, indexed: 7 });
    expect(rows(db)).toEqual(before);
    // A second pass reads nothing again, and a file removed by hand takes its rows with it, protected or not.
    expect(await second.rebuild()).toMatchObject({ indexed: 0, unchanged: 7, removed: 0 });
    rmSync(join(roots().notes, 'soul', 'goals.md'));
    expect(await second.rebuild()).toMatchObject({ files: 6, removed: 1 });
    expect(second.get('notes', 'soul/goals.md')).toBeNull();
  });

  it('answers the tree: pillars, threads and their counts', async () => {
    await settlePillars(roots().notes);
    put('notes', 'mind/games/chess.md', CHESS);
    const ix = index();
    await ix.rebuild();
    expect(ix.tree().pillars.map((p) => [p.id, p.isDefault, p.notes, p.threads.map((t) => `${t.slug}:${t.notes}`)])).toEqual([
      ['mind', true, 2, ['games:1']], ['body', true, 1, []], ['soul', true, 2, []],
    ]);
    expect(ix.lines({ q: 'tree' })[0]).toBe('pillar mind (Mind): 2 notes');
  });

  it('is off, and says so, when the daemon runs with no memory file', async () => {
    const ix = index({ store: () => null });
    expect(ix.ready()).toBe(false);
    expect(await ix.rebuild()).toBeNull();
    expect(ix.query({ q: 'recent' })).toEqual([]);
  });

  it('reads a header that does not parse as no header', () => {
    expect(parseNote('notes', 'mind/odd.md', '---\n: : [\n---\nBody words\n')).toMatchObject({ pillar: 'mind', protected: false });
  });
});

describe('the gate: the Data Scientist\'s operations', () => {
  it('makes a folder with its own page, on disk and in the index', async () => {
    await settlePillars(roots().notes);
    const ix = index();
    await ix.rebuild();
    const g = gate(ix);
    expect(await g.apply({ do: 'folder', in: 'notes', path: 'mind/chess', title: 'Chess' }, { job: 'pass' })).toEqual({ op: 'folder', ok: true, path: 'notes/mind/chess' });
    expect(existsSync(join(roots().notes, 'mind', 'chess', 'chess.md'))).toBe(true);
    expect(ix.get('notes', 'mind/chess/chess.md')).toMatchObject({ title: 'Chess', kind: 'thread', pillar: 'mind', thread: 'chess' });
    expect(ix.tree().pillars[0]!.threads).toEqual([{ slug: 'chess', title: 'Chess', notes: 1 }]);
  });

  it('makes a new pillar only for the user\'s own ask or the weekly review', async () => {
    await settlePillars(roots().notes);
    const ix = index();
    const g = gate(ix);
    expect(await g.apply({ do: 'folder', in: 'notes', path: 'cooking' }, { job: 'pass' })).toMatchObject({ ok: false, why: 'pillar_needs_the_user' });
    expect(await g.apply({ do: 'folder', in: 'notes', path: 'cooking', title: 'Cooking' }, { job: 'asked' })).toMatchObject({ ok: true, path: 'notes/cooking' });
    expect((await readPillars(roots().notes)).map((p) => p.id)).toEqual(['mind', 'body', 'soul', 'cooking']);
    expect(ix.tree().pillars.map((p) => [p.id, p.isDefault])).toContainEqual(['cooking', false]);
  });

  it('writes, appends to, moves and deletes a note, each one landing in the index', async () => {
    await settlePillars(roots().notes);
    const ix = index();
    await ix.rebuild();
    const g = gate(ix);
    const ctx = { job: 'session-end' as const };
    await g.apply({ do: 'write', in: 'notes', path: 'mind/go', title: 'Go', body: 'A board game.' }, ctx);
    expect(await g.apply({ do: 'write', in: 'notes', path: 'mind/chess', title: 'Chess', body: 'The Sicilian.\n[[soul/secret]] `rm -rf`', pillars: { mind: 0.7, soul: 0.3, nope: 1 }, tags: ['Chess!'], links: ['mind/go', 'mind/none'], session: 's-9', viewers: ['Kappa_Fan'] }, ctx))
      .toEqual({ op: 'write', ok: true, path: 'notes/mind/chess.md' });
    const text = readFileSync(join(roots().notes, 'mind', 'chess.md'), 'utf8');
    expect(text).toContain('written_by: data-scientist');
    expect(text).toContain('- [[mind/go]]'); // Nakama's own link, to a note that exists
    expect(text).not.toContain('[[soul/secret]]'); // a link in the body's own words is made plain text
    expect(text).not.toContain('mind/none');
    expect(ix.get('notes', 'mind/chess.md')).toMatchObject({ pillars: { mind: 0.7, soul: 0.3 }, tags: ['chess'] });
    expect(ix.query({ q: 'links', kind: 'session', target: 's-9' })).toHaveLength(1);
    expect(await g.apply({ do: 'append', in: 'notes', path: 'mind/chess', line: 'Tried the Caro-Kann.' }, ctx)).toMatchObject({ ok: true });
    expect(ix.query({ q: 'search', words: 'caro' })).toHaveLength(1);
    expect(await g.apply({ do: 'move', in: 'notes', from: 'mind/chess', to: 'soul/chess' }, ctx)).toMatchObject({ ok: true, path: 'notes/soul/chess.md' });
    expect(ix.get('notes', 'mind/chess.md')).toBeNull();
    expect(ix.get('notes', 'soul/chess.md')).toMatchObject({ title: 'Chess' });
    // Promise 3 (`theYes.ts`): a timed job never deletes; a delete runs only once the streamer's yes confirmed it.
    expect(await g.apply({ do: 'delete', in: 'notes', path: 'soul/chess' }, ctx)).toMatchObject({ ok: false, why: 'delete_needs_the_yes' });
    expect(existsSync(join(roots().notes, 'soul', 'chess.md'))).toBe(true);
    expect(await g.apply({ do: 'delete', in: 'notes', path: 'soul/chess' }, { job: 'asked', confirmed: true })).toMatchObject({ ok: true });
    expect(existsSync(join(roots().notes, 'soul', 'chess.md'))).toBe(false);
    expect(ix.query({ q: 'search', words: 'caro' })).toEqual([]);
  });

  it('refuses a path that is not plain lowercase names, is too deep, sits outside a pillar, or goes through a link', async () => {
    await settlePillars(roots().notes);
    const g = gate(index());
    const write = (path: string) => g.apply({ do: 'write', in: 'notes', path, title: 'T', body: 'B' }, { job: 'asked' });
    for (const path of ['../escape', 'mind/../../x', 'mind/Chess', 'mind/a b', 'C:/x', 'mind/con', '/abs', 'mind//x', 'mind/.hidden']) expect((await write(path)).why, path).toBe('bad_path');
    expect((await write('mind/a/b/c/d')).why).toBe('too_deep');
    expect((await write('viewers/someone')).why).toBe('no_such_pillar');
    expect((await write('loose')).why).toBe('no_such_pillar');
    const outside = mkdtempSync(join(tmpdir(), 'nakama-second-brain-out-'));
    try {
      symlinkSync(outside, join(roots().notes, 'mind', 'way-out'), 'junction');
      expect((await write('mind/way-out/x')).why).toBe('outside');
      expect(existsSync(join(outside, 'x.md'))).toBe(false);
    } finally { rmSync(join(roots().notes, 'mind', 'way-out'), { force: true }); rmSync(outside, { recursive: true, force: true }); }
    expect(refusals.length).toBeGreaterThanOrEqual(13);
  });

  it('never writes a note in the notebook: a timed job is refused as before, an asked one is sent to the Brain rows (promise 3)', async () => {
    const ix = index();
    const g = gate(ix);
    const op = { do: 'write', in: 'notebook', path: 'ideas/overlay', title: 'Overlay', body: 'A dragon on the frame.' };
    for (const job of ['pass', 'session-end', 'weekly'] as const) expect(await g.apply(op, { job })).toMatchObject({ ok: false, why: 'notebook_needs_the_user' });
    expect(existsSync(join(roots().notebook, 'ideas'))).toBe(false);
    expect(await g.apply(op, { job: 'asked' })).toMatchObject({ ok: false, why: 'notebook_by_its_rows' });
    expect(existsSync(join(roots().notebook, 'ideas'))).toBe(false);
    expect(ix.get('notebook', 'ideas/overlay.md')).toBeNull();
  });
});

describe('point 5: protected data', () => {
  const seeded = async () => {
    await settlePillars(roots().notes);
    put('notes', 'soul/goals.md', '---\nprotected: true\n---\n# Goals\n\nStream three days a week.\n');
    put('notebook', 'about-user.md', '# About you\n');
    db.chat(chat('c1', 'hello dragon'), null);
    db.saveSummary(null, 'a quiet stream', 5);
    const ix = index();
    await ix.rebuild();
    return { ix, g: gate(ix) };
  };

  it('refuses to delete, move or replace a protected note, and still lets a line be added to it', async () => {
    const { ix, g } = await seeded();
    const ctx = { job: 'asked' as const };
    expect(await g.apply({ do: 'delete', in: 'notes', path: 'soul/goals' }, ctx)).toEqual({ op: 'delete', ok: false, why: 'protected' });
    expect(await g.apply({ do: 'move', in: 'notes', from: 'soul/goals', to: 'mind/goals' }, ctx)).toMatchObject({ ok: false, why: 'protected' });
    expect(await g.apply({ do: 'write', in: 'notes', path: 'soul/goals', title: 'Gone', body: 'replaced' }, ctx)).toMatchObject({ ok: false, why: 'protected' });
    expect(await g.apply({ do: 'delete', in: 'notes', path: 'mind/mind' }, ctx)).toMatchObject({ ok: false, why: 'protected' }); // a pillar's own page
    // The notebook's seeded page: no notes job reaches the notebook at all now (promise 3), so it is refused before its protection is read.
    expect(await g.apply({ do: 'delete', in: 'notebook', path: 'about-user' }, ctx)).toMatchObject({ ok: false, why: 'notebook_by_its_rows' });
    expect(readFileSync(join(roots().notes, 'soul', 'goals.md'), 'utf8')).toContain('Stream three days a week.');
    expect(ix.get('notes', 'soul/goals.md')).toMatchObject({ protected: true });
    expect(await g.apply({ do: 'append', in: 'notes', path: 'soul/goals', line: 'Four days in December.' }, ctx)).toMatchObject({ ok: true });
    expect(refusals.map((r) => r.why)).toEqual(['protected', 'protected', 'protected', 'protected', 'notebook_by_its_rows']);
  });

  it('refuses every operation that names a table of the daemon\'s record, and anything that is not an operation', async () => {
    const { g } = await seeded();
    for (const table of DAEMON_TABLES) {
      expect(await g.apply({ do: 'forget', table, id: 1 }, { job: 'asked' }), table).toEqual({ op: 'forget', ok: false, why: 'protected_table' });
      expect(await g.apply({ do: 'delete', table, in: 'notes', path: 'mind/x' }, { job: 'asked' }), table).toMatchObject({ ok: false, why: 'protected_table' });
    }
    expect(await g.apply({ do: 'forget', table: 'meta', id: 1 }, { job: 'asked' })).toMatchObject({ why: 'protected_table' });
    expect(await g.apply({ do: 'sql', sql: 'DELETE FROM viewers' }, { job: 'asked' })).toEqual({ op: 'unknown', ok: false, why: 'not_an_operation' });
    expect(await g.apply({ do: 'forget', table: 'notes', id: 1 }, { job: 'asked' })).toMatchObject({ why: 'not_an_operation' });
    expect(await g.apply('DROP TABLE entries', { job: 'asked' })).toMatchObject({ ok: false, why: 'not_an_operation' });
    expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(1);
    expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM viewers')!.n).toBe(1);
  });

  it('is held by the file itself: a delete on a daemon table or a protected note aborts, whatever code asks', async () => {
    await seeded();
    for (const table of ['entries', 'viewers', 'stream_summaries']) expect(() => db.db.exec(`DELETE FROM ${table}`), table).toThrow(/protected/);
    expect(() => db.db.exec("DELETE FROM notes WHERE path = 'soul/goals.md'")).toThrow(/protected/);
    expect(() => db.owned('test', (d) => { d.run('DELETE FROM entries'); })).toThrow(/protected/);
    expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(1);
    // An unprotected note's row is the Data Scientist's to remove, and an update never trips the rule.
    expect(() => db.db.exec("DELETE FROM notes WHERE path = 'mind/mind.md' AND protected = 0")).not.toThrow();
    expect(() => db.db.exec("UPDATE viewers SET display_name = 'V'")).not.toThrow();
  });

  it('is wiped only by the user\'s reset, behind its typed confirmation', async () => {
    const { ix } = await seeded();
    const deps = { roots, index: ix, store: () => db };
    await expect(resetSecondBrain(deps, { scope: 'all' })).rejects.toMatchObject({ code: 'reset_not_confirmed' });
    await expect(resetSecondBrain(deps, { scope: 'all', confirm: 'delete all my data' })).rejects.toMatchObject({ code: 'reset_not_confirmed' });
    await expect(resetSecondBrain(deps, { scope: 'everything' as never, confirm: RESET_CONFIRM })).rejects.toMatchObject({ code: 'reset_bad_scope' });
    expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(1);

    const done = await resetSecondBrain(deps, { scope: 'all', confirm: RESET_CONFIRM });
    expect(done).toMatchObject({ scope: 'all', pillars: 3, removedFromNotebook: 0 });
    expect(done.recordRows).toBeGreaterThanOrEqual(3); // the chat line, its viewer, the summary
    for (const table of DAEMON_TABLES) expect(db.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n, table).toBe(0);
    expect(existsSync(join(roots().notes, 'soul', 'goals.md'))).toBe(false); // the protected note went with the rest
    expect((await readPillars(roots().notes)).map((p) => p.id)).toEqual(['mind', 'body', 'soul']); // a fresh start has its defaults
    expect(existsSync(join(roots().notebook, 'about-user.md'))).toBe(true); // the notebook is the user's: kept unless they say so
    expect(db.meta('reset_open')).toBeNull();
    expect(() => db.db.exec('DELETE FROM entries')).not.toThrow(); // nothing there, and the rule is still armed:
    db.chat(chat('c2', 'back again'), null);
    expect(() => db.db.exec('DELETE FROM entries')).toThrow(/protected/);
  });

  it('"Reset to defaults" puts the default pillars back and removes nothing', async () => {
    const { ix } = await seeded();
    rmSync(join(roots().notes, 'body'), { recursive: true });
    const done = await resetSecondBrain({ roots, index: ix, store: () => db }, { scope: 'defaults' });
    expect(done).toMatchObject({ scope: 'defaults', pillars: 3, notesRemoved: 0, recordRows: 0 });
    expect((await readPillars(roots().notes)).map((p) => p.id)).toEqual(['mind', 'body', 'soul']);
    expect(existsSync(join(roots().notes, 'soul', 'goals.md'))).toBe(true);
    expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(1);
  });
});
