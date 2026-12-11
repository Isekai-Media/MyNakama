/**
 * Paged reads of the memory file. The engine's calls are synchronous, so nothing here ever asks
 * for "all of it": every read is at most `PAGE_MAX` rows, continued from the last row seen (time, then id).
 * What comes back is saved text. It is data: a caller that puts it in a prompt fences it first.
 */
import type { Db } from './engine.js';

export const PAGE_MAX = 200;

export interface Cursor { ts: number; id: number }

export interface MemorySession {
  /** Nakama's own number for the session (its row number): what a route is asked by, never the text id. */
  index: number;
  id: string;
  startedAt: number;
  endedAt: number | null;
  source: string;
  platforms: string[];
  title: string | null;
  game: string | null;
}

export interface MemoryViewer {
  id: number;
  platform: string;
  userId: string | null;
  username: string;
  displayName: string;
  firstSeen: number;
  lastSeen: number;
  lineCount: number;
  sessionCount: number;
}

export interface MemoryEntry {
  id: number;
  sessionId: string | null;
  ts: number;
  kind: 'chat' | 'mic' | 'reply' | 'event';
  platform: string | null;
  personaId: string | null;
  extId: string | null;
  replyTo: string | null;
  mention: boolean;
  hidden: boolean;
  test: boolean;
  text: string;
  data: Record<string, unknown> | null;
  /** `userId`: the platform's own id for the viewer, when the platform gave one (the people note's key needs it for a
   *  login with no ASCII shape, `peopleNoteKey`). */
  viewer: { id: number; username: string; displayName: string; userId?: string | null } | null;
  /** The session's own number and start, when the line was said inside one. */
  sessionIndex: number | null;
  sessionStartedAt: number | null;
}

const ENTRY = `SELECT e.id, e.session_id, e.ts, e.kind, e.platform, e.persona_id, e.ext_id, e.reply_to, e.mention, e.hidden, e.test, e.text, e.data,
  e.viewer_id, v.username AS v_username, v.display_name AS v_display, v.user_id AS v_user_id, s.rowid AS s_index, s.started_at AS s_started
  FROM entries e LEFT JOIN viewers v ON v.id = e.viewer_id LEFT JOIN sessions s ON s.id = e.session_id`;
const SESSION = 'SELECT s.rowid AS idx, s.* FROM sessions s';
const VIEWER = 'SELECT * FROM viewers';

type Row = Record<string, unknown>;
const page = (limit: number | undefined): number => Math.min(PAGE_MAX, Math.max(1, Math.floor(limit ?? PAGE_MAX)));

function entry(r: Row): MemoryEntry {
  let data: Record<string, unknown> | null = null;
  try { const v: unknown = r.data ? JSON.parse(r.data as string) : null; data = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null; } catch { data = null; }
  return {
    id: r.id as number, sessionId: (r.session_id as string | null) ?? null, ts: r.ts as number, kind: r.kind as MemoryEntry['kind'],
    platform: (r.platform as string | null) ?? null, personaId: (r.persona_id as string | null) ?? null, extId: (r.ext_id as string | null) ?? null,
    replyTo: (r.reply_to as string | null) ?? null, mention: r.mention === 1, hidden: r.hidden === 1, test: r.test === 1, text: r.text as string, data,
    viewer: r.viewer_id == null ? null : { id: r.viewer_id as number, username: r.v_username as string, displayName: r.v_display as string, userId: (r.v_user_id as string | null) ?? null },
    sessionIndex: (r.s_index as number | null) ?? null, sessionStartedAt: (r.s_started as number | null) ?? null,
  };
}

const session = (r: Row): MemorySession => ({
  index: r.idx as number, id: r.id as string, startedAt: r.started_at as number, endedAt: (r.ended_at as number | null) ?? null, source: r.source as string,
  platforms: list(r.platforms as string), title: (r.title as string | null) ?? null, game: (r.game as string | null) ?? null,
});

const viewer = (r: Row): MemoryViewer => ({
  id: r.id as number, platform: r.platform as string, userId: (r.user_id as string | null) ?? null, username: r.username as string, displayName: r.display_name as string,
  firstSeen: r.first_seen as number, lastSeen: r.last_seen as number, lineCount: r.line_count as number, sessionCount: r.session_count as number,
});

/** A name typed into the viewer search, as a LIKE pattern in which nothing the user typed is a wildcard. */
const LIKE_ESCAPE = '!';
const contains = (q: string): string => `%${q.replace(/[!%_]/g, (c) => LIKE_ESCAPE + c)}%`;

/** A viewer list narrowed to one platform: a bound parameter, never text in the query. */
const onPlatform = (platform: string | undefined): { where: string; params: string[] } =>
  (platform === undefined ? { where: '', params: [] } : { where: 'platform = ? AND ', params: [platform] });

export class MemoryReader {
  constructor(private readonly db: Db) {}

  /** Sessions, newest first. `before` continues from the last one's start. */
  sessions(q: { before?: number; limit?: number }): MemorySession[] {
    return this.db.all<Row>(`${SESSION} WHERE s.started_at < ? ORDER BY s.started_at DESC, s.id DESC LIMIT ?`, q.before ?? Number.MAX_SAFE_INTEGER, page(q.limit)).map(session);
  }

  /** Sessions, newest first, continued from the last one seen (its own number). */
  sessionsPage(q: { beforeIndex?: number; limit?: number }): MemorySession[] {
    const last = q.beforeIndex === undefined ? undefined : this.sessionByIndex(q.beforeIndex);
    if (q.beforeIndex !== undefined && !last) return [];
    const b = last ? { at: last.startedAt, index: last.index } : { at: Number.MAX_SAFE_INTEGER, index: Number.MAX_SAFE_INTEGER };
    return this.db.all<Row>(`${SESSION} WHERE s.started_at < ? OR (s.started_at = ? AND s.rowid < ?) ORDER BY s.started_at DESC, s.rowid DESC LIMIT ?`, b.at, b.at, b.index, page(q.limit)).map(session);
  }

  /** One session by its own number, or null. */
  sessionByIndex(index: number): MemorySession | null {
    const r = this.db.get<Row>(`${SESSION} WHERE s.rowid = ?`, index);
    return r ? session(r) : null;
  }

  /** Where one saved row sits in time, to continue a page from it; null when there is no such row. */
  cursorOf(entryId: number): Cursor | null {
    const r = this.db.get<{ ts: number }>('SELECT ts FROM entries WHERE id = ?', entryId);
    return r ? { ts: r.ts, id: entryId } : null;
  }

  /** The newest saved row: its id and its time. Rows are never deleted, so its id is also how many there are. */
  newest(): { id: number; ts: number } | null {
    return this.db.get<{ id: number; ts: number }>('SELECT id, ts FROM entries ORDER BY id DESC LIMIT 1') ?? null;
  }

  /** One session's lines in time order. `null` reads the lines said outside any session. */
  sessionEntries(sessionId: string | null, q: { after?: Cursor; limit?: number }): MemoryEntry[] {
    const a = q.after ?? { ts: -1, id: 0 };
    const where = sessionId === null ? 'e.session_id IS NULL' : 'e.session_id = ?';
    const params = sessionId === null ? [] : [sessionId];
    return this.db.all<Row>(`${ENTRY} WHERE ${where} AND (e.ts > ? OR (e.ts = ? AND e.id > ?)) ORDER BY e.ts, e.id LIMIT ?`, ...params, a.ts, a.ts, a.id, page(q.limit)).map(entry);
  }

  /** Viewers, most recently seen first; one platform's only when `platform` is given. */
  viewers(q: { before?: { lastSeen: number; id: number }; limit?: number; platform?: string }): MemoryViewer[] {
    const b = q.before ?? { lastSeen: Number.MAX_SAFE_INTEGER, id: Number.MAX_SAFE_INTEGER };
    const on = onPlatform(q.platform);
    return this.db.all<Row>(`${VIEWER} WHERE ${on.where}(last_seen < ? OR (last_seen = ? AND id < ?)) ORDER BY last_seen DESC, id DESC LIMIT ?`, ...on.params, b.lastSeen, b.lastSeen, b.id, page(q.limit)).map(viewer);
  }

  /** Viewers whose name holds `name`, most recently seen first. The name is matched as text, never as a pattern. */
  findViewers(name: string, q: { before?: { lastSeen: number; id: number }; limit?: number; platform?: string }): MemoryViewer[] {
    const b = q.before ?? { lastSeen: Number.MAX_SAFE_INTEGER, id: Number.MAX_SAFE_INTEGER };
    const like = contains(name);
    const on = onPlatform(q.platform);
    return this.db.all<Row>(
      `${VIEWER} WHERE ${on.where}(username LIKE ? ESCAPE '${LIKE_ESCAPE}' OR display_name LIKE ? ESCAPE '${LIKE_ESCAPE}') AND (last_seen < ? OR (last_seen = ? AND id < ?)) ORDER BY last_seen DESC, id DESC LIMIT ?`,
      ...on.params, like, like, b.lastSeen, b.lastSeen, b.id, page(q.limit)).map(viewer);
  }

  /** One viewer by Nakama's own number, or null. */
  viewerById(id: number): MemoryViewer | null {
    const r = this.db.get<Row>(`${VIEWER} WHERE id = ?`, id);
    return r ? viewer(r) : null;
  }

  /** One viewer's lines across every session, newest first. */
  viewerEntries(viewerId: number, q: { before?: Cursor; limit?: number }): MemoryEntry[] {
    const b = q.before ?? { ts: Number.MAX_SAFE_INTEGER, id: Number.MAX_SAFE_INTEGER };
    return this.db.all<Row>(`${ENTRY} WHERE e.viewer_id = ? AND (e.ts < ? OR (e.ts = ? AND e.id < ?)) ORDER BY e.ts DESC, e.id DESC LIMIT ?`, viewerId, b.ts, b.ts, b.id, page(q.limit)).map(entry);
  }

  /** Rows saved after `afterId`, oldest first: the live refresh. */
  since(afterId: number, limit?: number): MemoryEntry[] {
    return this.db.all<Row>(`${ENTRY} WHERE e.id > ? ORDER BY e.id LIMIT ?`, afterId, page(limit)).map(entry);
  }

  newestId(): number {
    return Number(this.db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM entries')?.id ?? 0);
  }
}

function list(json: string): string[] {
  try { const v: unknown = JSON.parse(json); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
