/**
 * THE NOTES INDEX (build point 4): every Markdown note of `memories/notes` and
 * `memories/notebook` as rows of `nakama-memory.db`, so a note is found by its pillar, its thread, its links, its
 * dates or its words without walking the folder.
 *
 * The Markdown files are the truth the user owns and edits. These rows are only read off them: `rebuild` walks the
 * two folders and makes the same rows again from nothing, so the index can be thrown away at any time. Nothing here
 * writes a Markdown file. Every write goes through the memory file's own queue (`MemoryDb.owned`), so the file keeps
 * one writing process and one order of writes.
 *
 * Full-text search is SQLite's FTS5 when this Node's SQLite has it. When it does not, `notes_fts` is a plain table
 * with the same two columns and the search is a `LIKE`: slower, never a store that fails to open.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import matter from 'gray-matter';
import { DEFAULT_PILLARS, PILLARS_FILE, type IndexedNote, type NoteQuery, type NoteRoot } from '@nakama/contracts/secondBrain';
import { noteLinks } from '../categorize.js';
import type { Db } from '../record/engine.js';
import type { MemoryDb } from '../record/store.js';
import { readPillars } from './pillars.js';

const NOTE_EXT = '.md';
/** The notes folder's generated index page (`memory/store.ts`): a listing, never a note. */
const GENERATED = new Set(['index.md']);
const QUERY_LIMIT = 20;
const SEARCH_TOKENS_MAX = 8;
const FTS_BODY_MAX_CHARS = 200_000;

type LinkKind = 'note' | 'session' | 'viewer';
interface ParsedNote {
  title: string;
  kind: string | null;
  pillar: string | null;
  thread: string | null;
  pillars: Record<string, number>;
  tags: string[];
  created: string | null;
  updated: string | null;
  writtenBy: string | null;
  protected: boolean;
  links: Array<{ kind: LinkKind; target: string }>;
  body: string;
}

const text = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const isoOf = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : text(v, 40));
const strings = (v: unknown, max = 40): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter((s): s is string => typeof s === 'string' && !!s.trim()).map((s) => s.trim().slice(0, 120)).slice(0, max);
const humanise = (slug: string): string => slug.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** `pillars:` as weights. A map of name to number is kept (0 to 1); a list of names shares the weight evenly. */
function weights(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (Array.isArray(raw)) {
    const names = strings(raw, 8).map((n) => n.toLowerCase());
    for (const n of names) out[n] = Math.round((1 / names.length) * 100) / 100;
  } else if (raw && typeof raw === 'object') {
    for (const [name, w] of Object.entries(raw as Record<string, unknown>).slice(0, 8)) {
      const n = Number(w);
      if (Number.isFinite(n) && n > 0) out[name.trim().toLowerCase().slice(0, 40)] = Math.min(1, Math.round(n * 100) / 100);
    }
  }
  return out;
}

/** One note's rows, read off its text and its place. Never throws: a header that does not parse is no header. */
export function parseNote(root: NoteRoot, path: string, raw: string): ParsedNote {
  let data: Record<string, unknown> = {};
  let body = raw;
  try { const m = matter(raw); data = m.data as Record<string, unknown>; body = m.content; } catch { /* the whole file is body */ }
  const parts = path.split('/');
  const name = parts[parts.length - 1]!.slice(0, -NOTE_EXT.length);
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  const inFolders = root === 'notes' && parts.length >= 2;
  const pillar = text(data.pillar, 40)?.toLowerCase() ?? (inFolders ? parts[0]! : null);
  const thread = text(data.thread, 160)?.toLowerCase() ?? (inFolders && parts.length >= 3 ? parts.slice(1, -1).join('/') : null);
  const pillars = weights(data.pillars);
  if (pillar && Object.keys(pillars).length === 0) pillars[pillar] = 1;
  const links: ParsedNote['links'] = [];
  const add = (kind: LinkKind, target: string): void => { if (target && !links.some((l) => l.kind === kind && l.target === target)) links.push({ kind, target }); };
  for (const target of noteLinks(body).slice(0, 200)) add('note', target);
  for (const s of [...strings(data.session, 1), ...strings(data.sessions)]) add('session', s);
  for (const v of strings(data.viewers)) add('viewer', v.toLowerCase());
  return {
    title: text(data.title) ?? heading?.slice(0, 200) ?? humanise(name),
    kind: text(data.kind, 40),
    pillar, thread, pillars,
    tags: strings(data.tags, 24),
    created: isoOf(data.created),
    updated: isoOf(data.updated),
    writtenBy: text(data.written_by, 40),
    protected: data.protected === true,
    links,
    body: body.replace(/^\n+/, ''),
  };
}

interface NoteRow {
  id: number; root: NoteRoot; path: string; title: string; kind: string | null; pillar: string | null; thread: string | null;
  tags: string; created: string | null; updated: string | null; protected: number; snippet?: string;
}

interface NotesIndexDeps {
  /** The memory file's writer now; null when the daemon runs with no memory store. */
  store: () => MemoryDb | null;
  /** The two folders, read at every call (the Nakama folder can move). */
  roots: () => Record<NoteRoot, string>;
  now?: () => number;
  /** False: never make the FTS5 table (the plain fallback). For tests; a SQLite without FTS5 lands there by itself. */
  fts?: boolean;
}

export interface RebuildResult { files: number; indexed: number; unchanged: number; removed: number; fts: boolean }
interface NotesTree { pillars: Array<{ id: string; title: string; isDefault: boolean; notes: number; threads: Array<{ slug: string; title: string; notes: number }> }> }

export class NotesIndex {
  private readyFor: MemoryDb | null = null;
  private ftsReal = false;

  constructor(private readonly deps: NotesIndexDeps) {}

  private now(): number { return (this.deps.now ?? Date.now)(); }

  /** The writer, with the search table made on it; null when there is no writable memory file. */
  private open(): MemoryDb | null {
    const store = this.deps.store();
    if (!store || store.status().state !== 'ok') return null;
    if (this.readyFor === store) return store;
    try {
      const table = (): string | undefined => store.db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'")?.sql;
      if (!table()) {
        try {
          if (this.deps.fts === false) throw new Error('fts off');
          store.db.exec("CREATE VIRTUAL TABLE notes_fts USING fts5(title, body, tokenize = 'unicode61')");
        } catch {
          store.db.exec('CREATE TABLE IF NOT EXISTS notes_fts(title TEXT NOT NULL, body TEXT NOT NULL)');
        }
      }
      this.ftsReal = /VIRTUAL TABLE/i.test(table() ?? '');
      this.readyFor = store;
      return store;
    } catch {
      return null; // a locked file: asked again at the next call
    }
  }

  /** True when the index can be written now. */
  ready(): boolean { return this.open() !== null; }
  /** True when the search runs on FTS5 (false: the plain fallback, or no index). */
  fts(): boolean { return this.open() !== null && this.ftsReal; }

  private abs(root: NoteRoot, rel: string): string {
    return join(this.deps.roots()[root], ...rel.split('/'));
  }

  /** Read one file into the index. `gone`: it is not on disk, and its rows were removed. */
  async indexFile(root: NoteRoot, rel: string): Promise<'indexed' | 'unchanged' | 'gone' | 'off' | 'waiting'> {
    const store = this.open();
    if (!store) return 'off';
    const info = await stat(this.abs(root, rel)).catch(() => null);
    if (!info?.isFile()) return this.forget(root, rel, { gone: true }) ? 'gone' : 'off';
    const mtime = Math.floor(info.mtimeMs);
    const seen = store.db.get<{ bytes: number; mtime: number; hash: string }>('SELECT bytes, mtime, hash FROM notes WHERE root = ? AND path = ?', root, rel);
    if (seen && seen.bytes === info.size && seen.mtime === mtime) return 'unchanged';
    const raw = await readFile(this.abs(root, rel), 'utf8');
    const hash = createHash('sha1').update(raw).digest('hex');
    const note = parseNote(root, rel, raw);
    const at = this.now();
    const did = store.owned('notes.index', (db) => {
      db.run(
        `INSERT INTO notes(root, path, title, kind, pillar, thread, tags, created, updated, written_by, protected, bytes, mtime, hash, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(root, path) DO UPDATE SET title = excluded.title, kind = excluded.kind, pillar = excluded.pillar, thread = excluded.thread,
           tags = excluded.tags, created = excluded.created, updated = excluded.updated, written_by = excluded.written_by,
           protected = excluded.protected, bytes = excluded.bytes, mtime = excluded.mtime, hash = excluded.hash, indexed_at = excluded.indexed_at`,
        root, rel, note.title, note.kind, note.pillar, note.thread, JSON.stringify(note.tags), note.created, note.updated, note.writtenBy,
        note.protected ? 1 : 0, info.size, mtime, hash, at);
      const id = db.get<{ id: number }>('SELECT id FROM notes WHERE root = ? AND path = ?', root, rel)!.id;
      db.run('DELETE FROM note_pillars WHERE note_id = ?', id);
      for (const [pillar, weight] of Object.entries(note.pillars)) db.run('INSERT OR IGNORE INTO note_pillars(note_id, pillar, weight) VALUES (?, ?, ?)', id, pillar, weight);
      db.run('DELETE FROM note_links WHERE note_id = ?', id);
      for (const link of note.links) db.run('INSERT OR IGNORE INTO note_links(note_id, kind, target) VALUES (?, ?, ?)', id, link.kind, link.target);
      db.run('DELETE FROM notes_fts WHERE rowid = ?', id);
      db.run('INSERT INTO notes_fts(rowid, title, body) VALUES (?, ?, ?)', id, note.title, note.body.slice(0, FTS_BODY_MAX_CHARS));
    });
    return did === 'done' ? 'indexed' : did;
  }

  /**
   * Remove one note's rows. `gone`: its file is no longer on disk, so the row has nothing left to describe and its
   * protected mark goes with it (the file is the truth). Without `gone`, a protected note's row is refused by the
   * file itself (the `protect_notes` trigger) and this throws.
   */
  forget(root: NoteRoot, rel: string, opts: { gone?: boolean } = {}): boolean {
    const store = this.open();
    if (!store) return false;
    const row = store.db.get<{ id: number }>('SELECT id FROM notes WHERE root = ? AND path = ?', root, rel);
    if (!row) return true;
    return store.owned('notes.forget', (db) => {
      if (opts.gone) db.run('UPDATE notes SET protected = 0 WHERE id = ?', row.id);
      db.run('DELETE FROM notes WHERE id = ?', row.id);
      db.run('DELETE FROM note_pillars WHERE note_id = ?', row.id);
      db.run('DELETE FROM note_links WHERE note_id = ?', row.id);
      db.run('DELETE FROM notes_fts WHERE rowid = ?', row.id);
    }) === 'done';
  }

  /** Remove one row of an owned table by its id (the gate's `forget`; the gate has checked the table's name). */
  forgetRow(table: 'note_pillars' | 'note_links' | 'pillars' | 'threads', id: number): boolean {
    const store = this.open();
    if (!store) return false;
    let changes = 0;
    store.owned('notes.forget-row', (db) => { changes = db.run(`DELETE FROM ${table} WHERE rowid = ?`, id).changes; });
    return changes > 0;
  }

  /** Every Markdown file under one folder, as paths inside it. Dot-entries are never notes; a link is never followed. */
  private async walk(base: string, rel = ''): Promise<string[]> {
    const out: string[] = [];
    for (const entry of await readdir(join(base, rel), { withFileTypes: true }).catch(() => [])) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) out.push(...(await this.walk(base, path)));
      else if (entry.isFile() && entry.name.endsWith(NOTE_EXT) && !GENERATED.has(path.toLowerCase())) out.push(path);
    }
    return out;
  }

  /**
   * Make the index match the Markdown: every file read (one whose size and time are unchanged is skipped), every row
   * whose file is gone removed, and the pillars and threads read off `Pillars.md` and the folders. Run on a fresh
   * memory file it makes every row from nothing.
   */
  async rebuild(): Promise<RebuildResult | null> {
    const store = this.open();
    if (!store) return null;
    const result: RebuildResult = { files: 0, indexed: 0, unchanged: 0, removed: 0, fts: this.ftsReal };
    const roots = this.deps.roots();
    for (const root of ['notes', 'notebook'] as const) {
      const onDisk = new Set(await this.walk(roots[root]));
      for (const rel of onDisk) {
        result.files++;
        const did = await this.indexFile(root, rel).catch(() => 'off' as const);
        if (did === 'indexed') result.indexed++; else if (did === 'unchanged') result.unchanged++;
      }
      for (const row of store.db.all<{ path: string }>('SELECT path FROM notes WHERE root = ?', root)) {
        if (!onDisk.has(row.path) && this.forget(root, row.path, { gone: true })) result.removed++;
      }
    }
    await this.syncStructure();
    return result;
  }

  /** The pillars (`Pillars.md`) and the threads (the folders inside each pillar), as rows. */
  async syncStructure(): Promise<void> {
    const store = this.open();
    if (!store) return;
    const root = this.deps.roots().notes;
    const pillars = await readPillars(root);
    const threads: Array<{ pillar: string; slug: string }> = [];
    const folders = async (pillar: string, rel: string, depth: number): Promise<void> => {
      if (depth > 3) return;
      for (const entry of await readdir(join(root, pillar, rel), { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const slug = rel ? `${rel}/${entry.name}` : entry.name;
        threads.push({ pillar, slug });
        await folders(pillar, slug, depth + 1);
      }
    };
    for (const p of pillars) await folders(p.id, '', 1);
    const defaults = new Set<string>(DEFAULT_PILLARS.map((p) => p.id));
    const at = this.now();
    store.owned('notes.structure', (db) => {
      const keep = new Set(pillars.map((p) => p.id));
      for (const row of db.all<{ id: string }>('SELECT id FROM pillars')) if (!keep.has(row.id)) db.run('DELETE FROM pillars WHERE id = ?', row.id);
      pillars.forEach((p, i) => db.run(
        'INSERT INTO pillars(id, title, position, is_default, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, position = excluded.position, is_default = excluded.is_default',
        p.id, p.title, i, defaults.has(p.id) ? 1 : 0, at));
      const live = new Set(threads.map((t) => `${t.pillar}\0${t.slug}`));
      for (const row of db.all<{ id: number; pillar: string; slug: string }>('SELECT id, pillar, slug FROM threads')) if (!live.has(`${row.pillar}\0${row.slug}`)) db.run('DELETE FROM threads WHERE id = ?', row.id);
      for (const t of threads) {
        const leaf = t.slug.split('/').pop()!;
        const title = db.get<{ title: string }>('SELECT title FROM notes WHERE root = ? AND path = ?', 'notes', `${t.pillar}/${t.slug}/${leaf}.md`)?.title ?? humanise(leaf);
        db.run('INSERT INTO threads(pillar, slug, title, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(pillar, slug) DO UPDATE SET title = excluded.title', t.pillar, t.slug, title, at);
      }
    });
  }

  // ── the reads (the database chapter's named questions) ──

  private note(db: Db, row: NoteRow): IndexedNote {
    const pillars: Record<string, number> = {};
    for (const p of db.all<{ pillar: string; weight: number }>('SELECT pillar, weight FROM note_pillars WHERE note_id = ? ORDER BY weight DESC', row.id)) pillars[p.pillar] = p.weight;
    let tags: string[] = [];
    try { tags = JSON.parse(row.tags) as string[]; } catch { /* none */ }
    return {
      root: row.root, path: row.path, title: row.title, kind: row.kind, pillar: row.pillar, thread: row.thread, pillars, tags,
      created: row.created, updated: row.updated, protected: row.protected === 1,
      ...(row.snippet ? { snippet: row.snippet.replace(/\s+/g, ' ').trim().slice(0, 200) } : {}),
    };
  }

  /** One note's row, or null. */
  get(root: NoteRoot, rel: string): IndexedNote | null {
    const store = this.open();
    const row = store?.db.get<NoteRow>('SELECT * FROM notes WHERE root = ? AND path = ?', root, rel);
    return store && row ? this.note(store.db, row) : null;
  }

  count(): number {
    return Number(this.open()?.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notes')?.n ?? 0);
  }

  /** The notes a named question finds, best first. `tree` is `tree()`. */
  query(q: NoteQuery, limit = QUERY_LIMIT): IndexedNote[] {
    const store = this.open();
    if (!store) return [];
    const db = store.db;
    const max = Math.max(1, Math.min(100, Math.floor(limit)));
    const newest = 'ORDER BY COALESCE(n.updated, n.created, \'\') DESC, n.mtime DESC LIMIT ?';
    let rows: NoteRow[] = [];
    if (q.q === 'search') {
      const tokens = (String(q.words ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, SEARCH_TOKENS_MAX);
      if (tokens.length === 0) return [];
      if (this.ftsReal) {
        rows = db.all<NoteRow>(
          "SELECT n.*, snippet(notes_fts, 1, '', '', ' … ', 12) AS snippet FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid WHERE notes_fts MATCH ? ORDER BY rank LIMIT ?",
          tokens.map((t) => `"${t}"`).join(' '), max);
      } else {
        const each = tokens.map(() => '(f.title LIKE ? OR f.body LIKE ?)').join(' AND ');
        rows = db.all<NoteRow>(`SELECT n.*, substr(f.body, 1, 160) AS snippet FROM notes_fts f JOIN notes n ON n.id = f.rowid WHERE ${each} ${newest}`,
          ...tokens.flatMap((t) => [`%${t}%`, `%${t}%`]), max);
      }
    } else if (q.q === 'pillar') {
      const pillar = String(q.pillar ?? '').toLowerCase();
      rows = q.thread
        ? db.all<NoteRow>(`SELECT n.* FROM notes n JOIN note_pillars p ON p.note_id = n.id WHERE p.pillar = ? AND n.thread = ? ORDER BY p.weight DESC, n.mtime DESC LIMIT ?`, pillar, String(q.thread).toLowerCase(), max)
        : db.all<NoteRow>(`SELECT n.* FROM notes n JOIN note_pillars p ON p.note_id = n.id WHERE p.pillar = ? ORDER BY p.weight DESC, n.mtime DESC LIMIT ?`, pillar, max);
    } else if (q.q === 'links') {
      rows = db.all<NoteRow>(`SELECT n.* FROM notes n JOIN note_links l ON l.note_id = n.id WHERE l.kind = ? AND l.target = ? ${newest}`, String(q.kind), String(q.target), max);
    } else if (q.q === 'recent') {
      rows = db.all<NoteRow>(`SELECT n.* FROM notes n ${newest}`, max);
    }
    return rows.map((row) => this.note(db, row));
  }

  /**
   * One note's own text, as the index holds it (header left out), found by its path inside its folder (with or without
   * `.md`, with or without its folder's name in front) or by its title. Only a note the index holds is ever found, so
   * a path that leaves the folders reads nothing. `in` absent tries the notes, then the notebook. Null: not there.
   */
  read(q: { in?: NoteRoot; path: string }): { note: IndexedNote; body: string } | null {
    const store = this.open();
    if (!store) return null;
    let rel = String(q.path ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    let root: NoteRoot | undefined = q.in === 'notes' || q.in === 'notebook' ? q.in : undefined;
    const lead = /^(notes|notebook)\//.exec(rel);
    if (lead) { root ??= lead[1] as NoteRoot; rel = rel.slice(lead[0].length); }
    if (!rel) return null;
    const file = rel.toLowerCase().endsWith(NOTE_EXT) ? rel : `${rel}${NOTE_EXT}`;
    const db = store.db;
    for (const r of root ? [root] : (['notes', 'notebook'] as const)) {
      const row = db.get<NoteRow>('SELECT * FROM notes WHERE root = ? AND path = ?', r, file)
        ?? db.get<NoteRow>('SELECT * FROM notes WHERE root = ? AND lower(title) = lower(?) ORDER BY mtime DESC LIMIT 1', r, rel.replace(/\.md$/i, ''));
      if (!row) continue;
      const body = db.get<{ body: string }>('SELECT body FROM notes_fts WHERE rowid = ?', row.id)?.body ?? '';
      return { note: this.note(db, row), body };
    }
    return null;
  }

  /** The pillars, their threads and how many notes each holds. */
  tree(): NotesTree {
    const store = this.open();
    if (!store) return { pillars: [] };
    const db = store.db;
    return {
      pillars: db.all<{ id: string; title: string; is_default: number }>('SELECT id, title, is_default FROM pillars ORDER BY position, id').map((p) => ({
        id: p.id, title: p.title, isDefault: p.is_default === 1,
        notes: Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM note_pillars WHERE pillar = ?', p.id)?.n ?? 0),
        threads: db.all<{ slug: string; title: string }>('SELECT slug, title FROM threads WHERE pillar = ? ORDER BY slug', p.id).map((t) => ({
          slug: t.slug, title: t.title,
          notes: Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notes WHERE root = 'notes' AND pillar = ? AND (thread = ? OR thread LIKE ?)", p.id, t.slug, `${t.slug}/%`)?.n ?? 0),
        })),
      })),
    };
  }

  /** A question's answer as plain lines, for a turn: one note a line, Nakama's own layout around the note's words. */
  lines(q: NoteQuery, limit = 12): string[] {
    if (q.q === 'tree') {
      return this.tree().pillars.flatMap((p) => [
        `pillar ${p.id} (${p.title}): ${p.notes} notes`,
        ...p.threads.map((t) => `  thread ${p.id}/${t.slug} (${t.title}): ${t.notes} notes`),
      ]);
    }
    return this.query(q, limit).map((n) => {
      const where = Object.entries(n.pillars).map(([p, w]) => `${p} ${w}`).join(', ');
      return [`${n.root}/${n.path}`, n.title, where || 'no pillar', n.updated ? `updated ${n.updated.slice(0, 10)}` : '', n.protected ? 'protected' : '', n.snippet ?? '']
        .filter(Boolean).join(' | ');
    });
  }
}

export { PILLARS_FILE };
