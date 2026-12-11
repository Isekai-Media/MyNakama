/**
 * The ONE door to SQLite. Nothing else in the daemon names `node:sqlite`: its API is a release
 * candidate in Node 24, so a change to it lands in this file only. It is loaded with `process.getBuiltinModule`
 * because the test runner cannot import it the normal way. Every call is synchronous, so every read is paged.
 */
import type { DatabaseSync, StatementSync } from 'node:sqlite';

/** The oldest Node whose built-in SQLite this store runs on (a release candidate since 24.15). */
export const MIN_NODE = [24, 15] as const;

/** True when this Node (or the version given) ships the SQLite the store needs. */
export function nodeSupportsStore(version: string = process.versions.node): boolean {
  const m = /^(\d+)\.(\d+)\./.exec(version);
  if (!m) return false;
  const major = Number(m[1]), minor = Number(m[2]);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

type SqlValue = string | number | bigint | null | Uint8Array;

export interface Db {
  readonly readOnly: boolean;
  exec(sql: string): void;
  run(sql: string, ...params: SqlValue[]): { changes: number; lastInsertRowid: number };
  get<T = Record<string, unknown>>(sql: string, ...params: SqlValue[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, ...params: SqlValue[]): T[];
  /** A consistent copy of the whole file at `path`, made by SQLite's own online backup while this one stays open.
   *  A write made through this handle during the copy is in the copy too. */
  backup(path: string): Promise<void>;
  close(): void;
}

interface OpenOptions {
  readOnly?: boolean;
  /** How long a write waits for another writer's lock. Short: the call is synchronous and holds the daemon. */
  busyTimeoutMs?: number;
}

const SQLITE_BUSY = 5, SQLITE_LOCKED = 6, SQLITE_CORRUPT = 11, SQLITE_NOTADB = 26;
const primary = (err: unknown): number | undefined => {
  const code = (err as { errcode?: unknown } | null)?.errcode;
  return typeof code === 'number' ? code & 0xff : undefined;
};
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Another writer holds the file: the write can be tried again later. */
export function isBusy(err: unknown): boolean {
  const c = primary(err);
  return c === SQLITE_BUSY || c === SQLITE_LOCKED || /database is locked|database table is locked/i.test(message(err));
}

/** The file is not a usable database. */
export function isCorrupt(err: unknown): boolean {
  const c = primary(err);
  return c === SQLITE_CORRUPT || c === SQLITE_NOTADB || /file is not a database|disk image is malformed/i.test(message(err));
}

/** A short code for a log line: never the statement or its values. */
export function errorCode(err: unknown): string {
  const c = primary(err);
  return c === undefined ? 'error' : `sqlite_${c}`;
}

export function openDb(path: string, opts: OpenOptions = {}): Db {
  if (!nodeSupportsStore()) throw new Error(`the memory store needs Node ${MIN_NODE.join('.')} or later; this is ${process.versions.node}`);
  const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!sqlite) throw new Error('this Node has no built-in SQLite');
  const readOnly = opts.readOnly ?? false;
  const raw: DatabaseSync = new sqlite.DatabaseSync(path, { readOnly });
  const statements = new Map<string, StatementSync>();
  const prepared = (sql: string): StatementSync => {
    let s = statements.get(sql);
    if (!s) { s = raw.prepare(sql); statements.set(sql, s); }
    return s;
  };
  try {
    raw.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(opts.busyTimeoutMs ?? 50))}`);
    if (!readOnly) raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
  } catch (err) {
    raw.close();
    throw err;
  }
  return {
    readOnly,
    exec: (sql) => raw.exec(sql),
    run: (sql, ...params) => {
      const r = prepared(sql).run(...params);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get: <T>(sql: string, ...params: SqlValue[]) => prepared(sql).get(...params) as T | undefined,
    all: <T>(sql: string, ...params: SqlValue[]) => prepared(sql).all(...params) as T[],
    backup: async (path) => { await sqlite.backup(raw, path); },
    close: () => { statements.clear(); raw.close(); },
  };
}
