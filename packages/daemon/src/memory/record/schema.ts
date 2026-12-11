/**
 * The memory file's shape. A data topic is one `Topic`: a name and its numbered migrations, added
 * to `TOPICS`. A topic shaped like a timeline is a new `kind` in `entries`; one with its own shape is a new table.
 * Existing tables are never touched by a new topic.
 */
import type { Db } from './engine.js';

/** The file's format number (`PRAGMA user_version`). A file with a higher one is opened read only. */
export const FORMAT = 1;

export interface Topic {
  readonly name: string;
  /** Migration N is `migrations[N - 1]`. Append only: a shipped migration is never edited. */
  readonly migrations: readonly string[];
}

/** The meta key the user's danger reset holds at '1' inside its own transaction, and nowhere else. */
export const RESET_OPEN_KEY = 'reset_open';
const RESET_IS_OPEN = `COALESCE((SELECT value FROM meta WHERE key = '${RESET_OPEN_KEY}'), '0') = '1'`;
/**
 * PROTECTED DATA: a record the daemon owns, and a note marked protected, is deleted only
 * by the user's own reset. The file itself refuses any other delete: whatever code asks, the statement aborts unless
 * the reset's transaction is open (`MemoryDb.reset`). The daemon has no delete of its own on these tables, so nothing
 * else changes. Each topic protects its own tables, in a migration of its own.
 */
const protect = (...tables: string[]): string => tables.map((table) =>
  `CREATE TRIGGER protect_${table} BEFORE DELETE ON ${table} WHEN NOT ${RESET_IS_OPEN} BEGIN SELECT RAISE(ABORT, 'protected: a daemon-owned record is deleted only by the reset'); END;`).join('\n');

const core: Topic = {
  name: 'core',
  migrations: [`
    CREATE TABLE sessions(
      id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, ended_at INTEGER,
      source TEXT NOT NULL, platforms TEXT NOT NULL DEFAULT '[]', live TEXT NOT NULL DEFAULT '[]', title TEXT, game TEXT);
    CREATE TABLE viewers(
      id INTEGER PRIMARY KEY, platform TEXT NOT NULL, user_key TEXT NOT NULL, user_id TEXT,
      username TEXT NOT NULL, display_name TEXT NOT NULL,
      first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
      line_count INTEGER NOT NULL DEFAULT 0, session_count INTEGER NOT NULL DEFAULT 0, last_session TEXT, notes TEXT,
      UNIQUE(platform, user_key));
    CREATE TABLE legacy_viewer_notes(
      id INTEGER PRIMARY KEY, platform TEXT NOT NULL, legacy_key TEXT NOT NULL, username TEXT NOT NULL, display_name TEXT NOT NULL,
      first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, visits INTEGER NOT NULL, notes TEXT, claimed_by INTEGER,
      UNIQUE(platform, legacy_key));
    CREATE TABLE entries(
      id INTEGER PRIMARY KEY, session_id TEXT, ts INTEGER NOT NULL, kind TEXT NOT NULL,
      platform TEXT, viewer_id INTEGER, persona_id TEXT, ext_id TEXT, reply_to TEXT,
      mention INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, test INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL DEFAULT '', data TEXT);
    CREATE INDEX entries_session_ts ON entries(session_id, ts, id);
    CREATE INDEX entries_viewer_ts ON entries(viewer_id, ts, id);
    CREATE UNIQUE INDEX entries_chat_ext ON entries(ext_id, platform) WHERE kind = 'chat';
    CREATE UNIQUE INDEX entries_kind_ext ON entries(kind, ext_id) WHERE ext_id IS NOT NULL AND kind <> 'chat';
    CREATE TABLE marks(
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT NOT NULL, mark_id TEXT NOT NULL,
      scope TEXT NOT NULL, chat_event_id TEXT NOT NULL, platform TEXT NOT NULL, user_id TEXT, control TEXT NOT NULL);
    CREATE INDEX marks_mark ON marks(mark_id, id);
    CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // Migration 2: a hide or unhide carries its own order (the desk session that made it and its
  // revision there), so the order never depends on when the record reached this file. Rows from before carry
  // none (session ''): among themselves they keep the order they were written in. The unique index makes a
  // record written twice one record.
  `
    ALTER TABLE marks ADD COLUMN session TEXT NOT NULL DEFAULT '';
    ALTER TABLE marks ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX marks_op ON marks(session, revision, mark_id, action) WHERE session <> '';
  `,
  // Migration 3: the record is protected data.
  protect('sessions', 'viewers', 'legacy_viewer_notes', 'entries', 'marks'),
  // Migration 4: a viewer's count of refused links, kept for good. Additive:
  // every row already here reads 0, and no row is rewritten. A number only; nothing acts on it.
  'ALTER TABLE viewers ADD COLUMN link_strikes INTEGER NOT NULL DEFAULT 0',
  // Migration 5: the viewer's role, set only by the streamer through the panel's
  // route. Additive: every row already here reads 'viewer', and no row is rewritten. The file itself refuses any
  // other value.
  "ALTER TABLE viewers ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'moderator'))"],
};

/** Which mic sentence a spoken reply answered: told by the turn itself, kept so a phrase that starts playing later
 *  (or after a restart) is still named. Migration 2: the same for a chat reply, told by its draft (the chat line's
 *  id and platform), so a chat reply that is spoken names the line it answered. */
const links: Topic = {
  name: 'links',
  migrations: [
    'CREATE TABLE reply_links(reply_id TEXT PRIMARY KEY, mic_id TEXT NOT NULL, at INTEGER NOT NULL)',
    'CREATE TABLE chat_reply_links(reply_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, platform TEXT, at INTEGER NOT NULL)',
    protect('reply_links', 'chat_reply_links'),
  ],
};

/** Every topic, in order. A new topic is one more entry here. */
/** The data CLI's session digest: a model's words made from chat, checked before it is saved, one row per digest,
 *  keyed by the session it describes. Read back only inside a fence. Migration 3 (phase B): the hourly digest is
 *  retired and a row says which it is; rows from before are `hourly`, kept, never read. */
const summaries: Topic = {
  name: 'summaries',
  migrations: [`
    CREATE TABLE stream_summaries(id INTEGER PRIMARY KEY, session_id TEXT, at INTEGER NOT NULL, text TEXT NOT NULL);
    CREATE INDEX stream_summaries_session ON stream_summaries(session_id, at);
  `, protect('stream_summaries'),
  "ALTER TABLE stream_summaries ADD COLUMN kind TEXT NOT NULL DEFAULT 'hourly';"],
};

/**
 * THE NOTES INDEX: every Markdown note of `memories/notes` and `memories/notebook` as rows, so
 * a note is found by its pillar, its thread, its links, its dates or its words without reading the folder. The files
 * are the truth; these rows are read off them and can be thrown away and rebuilt (`memory/secondBrain/notesIndex.ts`). The
 * Data Scientist owns these tables through its gate; nothing else in the daemon writes them. Full-text search is its
 * own table, made outside the migrations (a SQLite without FTS5 must never stop the record from opening).
 */
const notes: Topic = {
  name: 'notes',
  migrations: [`
    CREATE TABLE pillars(id TEXT PRIMARY KEY, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, is_default INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE threads(id INTEGER PRIMARY KEY, pillar TEXT NOT NULL, slug TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(pillar, slug));
    CREATE TABLE notes(
      id INTEGER PRIMARY KEY, root TEXT NOT NULL, path TEXT NOT NULL, title TEXT NOT NULL, kind TEXT,
      pillar TEXT, thread TEXT, tags TEXT NOT NULL DEFAULT '[]', created TEXT, updated TEXT, written_by TEXT,
      protected INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, mtime INTEGER NOT NULL DEFAULT 0,
      hash TEXT NOT NULL DEFAULT '', indexed_at INTEGER NOT NULL,
      UNIQUE(root, path));
    CREATE INDEX notes_pillar ON notes(pillar, thread);
    CREATE TABLE note_pillars(note_id INTEGER NOT NULL, pillar TEXT NOT NULL, weight REAL NOT NULL, PRIMARY KEY(note_id, pillar));
    CREATE TABLE note_links(note_id INTEGER NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(note_id, kind, target));
    CREATE INDEX note_links_target ON note_links(kind, target);
    CREATE TRIGGER protect_notes BEFORE DELETE ON notes WHEN OLD.protected = 1 AND NOT ${RESET_IS_OPEN} BEGIN SELECT RAISE(ABORT, 'protected: a protected note is deleted only by the reset'); END;
  `],
};

/** The tables only the daemon's recorder writes: the raw memory. No operation of a CLI can remove a row of them. */
export const DAEMON_TABLES = ['sessions', 'viewers', 'legacy_viewer_notes', 'entries', 'marks', 'reply_links', 'chat_reply_links', 'stream_summaries'] as const;

export const TOPICS: readonly Topic[] = [core, links, summaries, notes];

export function fileFormat(db: Db): number {
  return Number(db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
}

interface MigrateOptions {
  /** The file's own path: the copy made before a migration is written beside it. */
  path: string;
  topics?: readonly Topic[];
  now?: () => number;
}

const stamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
/** A timestamp for a file name: `yyyymmdd-hhmmss`, UTC. */
export const fileStamp = stamp;

/**
 * Run each topic's missing migrations, in order, in ONE transaction. Before any migration on a file that already
 * holds rows, a consistent copy is written beside it (`VACUUM INTO`, SQLite's own synchronous copy).
 */
export function migrate(db: Db, opts: MigrateOptions): { applied: number; copy?: string } {
  const topics = opts.topics ?? TOPICS;
  const now = opts.now ?? Date.now;
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(topic TEXT NOT NULL, version INTEGER NOT NULL, applied_at INTEGER NOT NULL, PRIMARY KEY(topic, version))');
  const pending = topics.flatMap((topic) => {
    const done = Number(db.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations WHERE topic = ?', topic.name)?.v ?? 0);
    return topic.migrations.slice(done).map((sql, i) => ({ topic: topic.name, version: done + i + 1, sql }));
  });
  if (pending.length === 0) return { applied: 0 };
  let copy: string | undefined;
  if (hasRows(db)) {
    copy = `${opts.path}.before-migration-${stamp(now())}`;
    db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const m of pending) {
      db.exec(m.sql);
      db.run('INSERT INTO schema_migrations(topic, version, applied_at) VALUES (?, ?, ?)', m.topic, m.version, now());
    }
    db.exec(`PRAGMA user_version = ${FORMAT}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { applied: pending.length, ...(copy ? { copy } : {}) };
}

/** True when the file already holds something worth a copy: any session or any entry. */
function hasRows(db: Db): boolean {
  const table = (name: string): boolean => !!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", name);
  return (table('sessions') && !!db.get('SELECT 1 AS x FROM sessions LIMIT 1')) || (table('entries') && !!db.get('SELECT 1 AS x FROM entries LIMIT 1'));
}
