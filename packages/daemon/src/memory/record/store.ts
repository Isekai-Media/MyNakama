/**
 * The memory store: one SQLite file, written only here, only by the daemon. Every write goes
 * through `write`, so a locked file means a bounded queue (counted, logged without any saved text, retried in
 * order), never a stalled daemon and never a silent loss. A corrupt file is set aside, never deleted, and a fresh
 * one started. A file newer than this Nakama is opened read only. No brain has a handle on this file.
 */
import { existsSync, renameSync } from 'node:fs';
import { logger } from '../../core/logger.js';
import type { AlertEvent, ChatHiddenMark, MicSentenceEvent, StreamSession } from '../../core/events.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import type { SpokenUtterance } from '../../voice/utterance.js';
import { viewerKeyOf } from '../knowledge/paths.js';
import { errorCode, isBusy, isCorrupt, openDb, type Db } from './engine.js';
import { FORMAT, RESET_OPEN_KEY, fileFormat, fileStamp, migrate, type Topic } from './schema.js';
import { VIEWER_ROLES, type MemoryDbStatus, type ViewerRole } from '@nakama/contracts/memory';
export type { MemoryDbStatus } from '@nakama/contracts/memory';

/** Lines kept while the file is locked. Beyond it the oldest waiting line is dropped and counted. */
export const WRITE_QUEUE_MAX = 5000;
/** How often a waiting queue is tried again. */
const WRITE_RETRY_MS = 2000;
/** An event's details are small; a bigger JSON is cut to its kind and user. */
const DATA_MAX_CHARS = 4000;

interface MemoryDbOptions {
  path: string;
  now?: () => number;
  topics?: readonly Topic[];
  busyTimeoutMs?: number;
  queueMax?: number;
  retryMs?: number;
}

interface MarkRow {
  at: number;
  action: 'hide' | 'unhide';
  markId: string;
  scope: 'line' | 'user';
  chatEventId: string;
  platform: string;
  userId?: string;
  control: string;
  /** The order the operation carries: the desk session that made it, and its revision there. Absent on a row
   *  with no order of its own, which keeps the order it was written in. */
  session?: string;
  revision?: number;
}

/** What decides which of a mark's operations is the newest: carried by the operation, never by when it was written. */
export interface MarkOrder { session: string; revision: number; at: number }

/**
 * True when `a` is a later operation than `b`. Within one desk session the revision decides (the desk makes one
 * change at a time); across sessions the time each was made decides, since a session is one run of the daemon.
 * The same rule as `LATER_MARK` below, for a record that is not in the file. A full tie is not later.
 */
export function laterMarkOp(a: MarkOrder, b: MarkOrder): boolean {
  if (a.session === b.session) return a.revision > b.revision;
  return a.at > b.at || (a.at === b.at && a.session > b.session);
}

interface ChatReplyRow {
  ts: number; personaId: string; chatId: string; text: string; platform?: string;
  /** The Streamer.bot action that posted it. Absent on a reply that was not posted. */
  action?: string;
  /** The reply's own id (the draft's): the row's `ext_id`, shared with its spoken phrases. */
  replyId?: string;
  /** Why it was not posted: the reason of the withholding event (`voice_only`, `bot_not_connected`,
   *  `sb_not_connected`, `persona_stopped_before_send`, ...). Absent on a posted reply. */
  notPosted?: string;
}
type Opened = { state: 'ok' | 'read-only'; notice?: string; checked: boolean; check?: 'ok' | 'damaged'; setAside?: string };

interface Job { label: string; run: () => void }

/** A stored role as the daemon reads it: one of `VIEWER_ROLES`, else (no row, or a value the list does not name) 'viewer'. */
const asRole = (raw: unknown): ViewerRole => ((VIEWER_ROLES as readonly unknown[]).includes(raw) ? (raw as ViewerRole) : 'viewer');

export class MemoryDb {
  private queue: Job[] = [];
  /** `platform\0user_key` → the chat line whose own write made that viewer's row, until `firstLine` asks of it. */
  private readonly madeBy = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failed = 0;
  private dropped = 0;
  private droppedReported = 0;
  private skipped = 0;
  private bareIdLookups = 0;
  /** Chat lines already handed in (platform and id), newest last: a line reaches here twice, from the chat store and
   *  from the bus, and the second must not take a place in the queue. */
  private readonly recentChat = new Set<string>();

  private constructor(
    readonly db: Db,
    private readonly opts: MemoryDbOptions,
    private readonly opened: Opened,
  ) {}

  static open(opts: MemoryDbOptions): MemoryDb {
    const now = opts.now ?? Date.now;
    const ready = (db: Db): boolean => {
      const unclean = !!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
        && db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'clean_close'")?.value === '0';
      if (unclean && db.get<{ quick_check: string }>('PRAGMA quick_check')?.quick_check !== 'ok') throw new CorruptFile();
      if (unclean) logger.info('the last close was not clean; the memory file was checked: ok');
      migrate(db, { path: opts.path, topics: opts.topics, now });
      return unclean;
    };
    let db: Db | undefined;
    let opened: Opened;
    try {
      // An existing file is looked at read only first, so a newer Nakama's file is never touched (not even its journal mode).
      const newer = existsSync(opts.path) && (() => {
        const look = openDb(opts.path, { readOnly: true, busyTimeoutMs: opts.busyTimeoutMs });
        let keep = false;
        try {
          keep = fileFormat(look) > FORMAT;
        } finally {
          if (!keep) look.close(); // also when the file is not a database: nothing may hold it while it is set aside
        }
        if (keep) db = look;
        return keep;
      })();
      if (newer) {
        opened = { state: 'read-only', checked: false, notice: 'This memory file was made by a newer Nakama. It is open read only and nothing new is being saved.' };
      } else {
        db = openDb(opts.path, { busyTimeoutMs: opts.busyTimeoutMs });
        const unclean = ready(db);
        opened = { state: 'ok', checked: unclean, ...(unclean ? { check: 'ok' as const } : {}) };
      }
    } catch (err) {
      try { db?.close(); } catch { /* already closed */ }
      if (!(err instanceof CorruptFile) && !isCorrupt(err)) throw err;
      const setAside = moveAside(opts.path, now());
      logger.error({ setAside }, 'the memory file was damaged; it was set aside and a new one started');
      db = openDb(opts.path, { busyTimeoutMs: opts.busyTimeoutMs });
      migrate(db, { path: opts.path, topics: opts.topics, now });
      opened = { state: 'ok', checked: true, check: 'damaged', setAside, notice: `The memory file was damaged. It was set aside as ${setAside} and a new one was started.` };
    }
    const ready_ = db!;
    const store = new MemoryDb(ready_, opts, opened);
    if (opened.state === 'ok') store.write('open', () => ready_.run("INSERT INTO meta(key, value) VALUES ('clean_close', '0') ON CONFLICT(key) DO UPDATE SET value = '0'"));
    return store;
  }

  status(): MemoryDbStatus {
    return { path: this.opts.path, ...this.opened, waiting: this.queue.length, failed: this.failed, dropped: this.dropped, skipped: this.skipped, bareIdLookups: this.bareIdLookups };
  }

  // ── sessions ──

  startSession(s: StreamSession): void {
    this.write('session.start', () => this.db.run(
      'INSERT OR IGNORE INTO sessions(id, started_at, source, platforms, live, title, game) VALUES (?, ?, ?, ?, ?, ?, ?)',
      s.id, s.startedAt, s.source, JSON.stringify(s.platforms), JSON.stringify(s.platforms), s.title ?? null, s.game ?? null));
  }

  /** A platform joined or left a running session: `platforms` took part, `live` is live now. */
  updateSession(s: Pick<StreamSession, 'id' | 'platforms'>, live: readonly string[]): void {
    this.write('session.update', () => this.db.run(
      'UPDATE sessions SET platforms = ?, live = ? WHERE id = ? AND ended_at IS NULL', JSON.stringify(s.platforms), JSON.stringify(live), s.id));
  }

  stopSession(s: Pick<StreamSession, 'id'> & Partial<Pick<StreamSession, 'platforms'>>, at: number): void {
    this.write('session.stop', () => this.db.run(
      "UPDATE sessions SET ended_at = ?, live = '[]', platforms = COALESCE(?, platforms) WHERE id = ? AND ended_at IS NULL",
      at, s.platforms ? JSON.stringify(s.platforms) : null, s.id));
  }

  /** The sessions never closed (the daemon stopped mid-stream), newest first, each with its last saved row's time. */
  openSessions(): Array<{ session: StreamSession; live: string[]; lastActivity: number }> {
    return this.db.all<{ id: string; started_at: number; source: string; platforms: string; live: string; title: string | null; game: string | null; last: number | null }>(
      `SELECT s.*, (SELECT MAX(ts) FROM entries e WHERE e.session_id = s.id) AS last FROM sessions s WHERE s.ended_at IS NULL ORDER BY s.started_at DESC LIMIT ${OPEN_SESSIONS_PAGE}`,
    ).map((r) => ({
      session: {
        id: r.id, startedAt: r.started_at, source: r.source as StreamSession['source'], platforms: parseList(r.platforms) as StreamSession['platforms'],
        ...(r.title ? { title: r.title } : {}), ...(r.game ? { game: r.game } : {}),
      },
      live: parseList(r.live),
      lastActivity: Math.max(r.started_at, r.last ?? 0),
    }));
  }

  // ── entries ──

  /** A chat line. A line already saved (the same id) is not saved twice. A test line is saved, marked, with no viewer row. */
  chat(ev: ChatEvent, sessionId: string | null, hidden = false): void {
    const seen = `${ev.platform}\u0000${ev.id}`;
    if (this.recentChat.has(seen)) return; // already handed in: not queued a second time
    this.recentChat.add(seen);
    if (this.recentChat.size > RECENT_CHAT_MAX) this.recentChat.delete(this.recentChat.values().next().value!);
    this.write('chat', () => this.tx(() => {
      if (this.db.get("SELECT 1 AS x FROM entries WHERE kind = 'chat' AND ext_id = ? AND platform = ?", ev.id, ev.platform)) return;
      const viewerId = ev.test ? null : this.viewer(ev, sessionId);
      const data = { username: ev.username, displayName: ev.displayName, ...(ev.msgId ? { msgId: ev.msgId } : {}), ...(ev.senderRole ? { role: ev.senderRole } : {}), ...(ev.flags?.length ? { flags: ev.flags } : {}) };
      this.db.run(
        "INSERT INTO entries(session_id, ts, kind, platform, viewer_id, ext_id, hidden, test, text, data) VALUES (?, ?, 'chat', ?, ?, ?, ?, ?, ?, ?)",
        sessionId, ev.ts, ev.platform, viewerId, ev.id, hidden ? 1 : 0, ev.test ? 1 : 0, ev.message, JSON.stringify(data));
    }));
  }

  /** The chat line the companion was asked to answer by name. */
  setMention(chatId: string, platform?: string): void {
    const line = this.chatLine(chatId, platform);
    this.write('mention', () => this.db.run(`UPDATE entries SET mention = 1 WHERE id = ${line.sql}`, ...line.params));
  }

  setHidden(lines: ReadonlyArray<{ id: string; platform?: string }>, hidden: boolean): void {
    if (lines.length === 0) return;
    const targets = lines.map((l) => this.chatLine(l.id, l.platform));
    this.write('hidden', () => this.tx(() => {
      for (const t of targets) this.db.run(`UPDATE entries SET hidden = ? WHERE id = ${t.sql}`, hidden ? 1 : 0, ...t.params);
    }));
  }

  mark(m: MarkRow): void {
    this.write('mark', () => this.insertMark(m));
  }

  /** One operation, once: the same operation (session, revision, mark, action) written again is the row already there. */
  private insertMark(m: MarkRow): void {
    this.db.run(
      'INSERT OR IGNORE INTO marks(at, action, mark_id, scope, chat_event_id, platform, user_id, control, session, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      m.at, m.action, m.markId, m.scope, m.chatEventId, m.platform, m.userId ?? null, m.control, m.session ?? '', m.revision ?? 0);
  }

  /** Write one hide or unhide NOW. True only when it is in the file: never queued, so "kept" is never said of a mark that is not. */
  markNow(m: MarkRow): boolean {
    if (this.opened.state !== 'ok') return false;
    try {
      this.insertMark(m);
      return true;
    } catch (err) {
      if (!isBusy(err)) this.fail('mark', err);
      return false;
    }
  }

  /** The newest operation saved for one mark, by the order it carries; null when the file holds none. */
  latestMark(markId: string): (MarkOrder & { action: 'hide' | 'unhide' }) | null {
    return this.db.get<MarkOrder & { action: 'hide' | 'unhide' }>(
      `SELECT m.session, m.revision, m.at, m.action FROM marks m WHERE m.mark_id = ? AND NOT EXISTS (SELECT 1 FROM marks u WHERE u.mark_id = m.mark_id AND ${LATER_MARK}) LIMIT 1`, markId) ?? null;
  }

  /** The hides still in force: a mark whose newest operation is a hide. Selected by Nakama's own mark ids, never
   *  by anything a line's text holds, and never by the order the rows were written in. */
  activeMarks(): Array<Omit<ChatHiddenMark, 'buffered'>> {
    // Every one of them, a page at a time: there is no cap, because a hide dropped at start is a troll let back in.
    const rows: Array<{ id: number; at: number; mark_id: string; scope: string; chat_event_id: string; platform: string; user_id: string | null; control: string }> = [];
    for (let after = 0; ;) {
      const page = this.db.all<(typeof rows)[number]>(
        `SELECT m.* FROM marks m WHERE m.id > ? AND m.action = 'hide' AND NOT EXISTS (SELECT 1 FROM marks u WHERE u.mark_id = m.mark_id AND ${LATER_MARK}) ORDER BY m.id LIMIT ?`, after, MARKS_PAGE);
      rows.push(...page);
      if (page.length < MARKS_PAGE) break;
      after = page[page.length - 1]!.id;
    }
    return rows.map((r) => ({
      id: r.mark_id, scope: r.scope as 'line' | 'user', chatEventId: r.chat_event_id, platform: r.platform as ChatHiddenMark['platform'],
      ...(r.user_id ? { userId: r.user_id } : {}), at: r.at, reportedControl: r.control as ChatHiddenMark['reportedControl'],
    }));
  }

  /**
   * A reply to a chat line: posted, or drafted and withheld at the send (`notPosted`, kept in the row's data as
   * `posted: false` and its reason). It knows the chat line it answered, and carries that line's
   * platform and test mark. One reply is one row: when its spoken phrases were saved first (the same `replyId`),
   * that row becomes this one, with the reply's own text and how many phrases were heard.
   */
  chatReply(r: ChatReplyRow, sessionId: string | null): void {
    const line = this.chatLine(r.chatId, r.platform);
    this.write('reply', () => this.tx(() => {
      const asked = this.db.get<{ platform: string | null; test: number }>(`SELECT platform, test FROM entries WHERE id = ${line.sql}`, ...line.params);
      const replyTo = asked || !line.bare ? r.chatId : null; // a bare id that found no single line names nothing
      const how = r.notPosted ? { via: 'chat', posted: false, reason: r.notPosted } : { via: 'chat', action: r.action };
      const said = r.replyId ? this.db.get<{ id: number; data: string | null }>("SELECT id, data FROM entries WHERE kind = 'reply' AND ext_id = ?", r.replyId) : undefined;
      if (said) {
        const before = parseObject(said.data);
        const heard = Number(before.phrases ?? before.spoken ?? 0);
        this.db.run('UPDATE entries SET platform = ?, reply_to = ?, test = ?, text = ?, data = ? WHERE id = ?',
          asked?.platform ?? null, replyTo, asked?.test ?? 0, r.text, JSON.stringify({ ...how, ...(heard ? { spoken: heard } : {}) }), said.id);
        return;
      }
      this.db.run(
        "INSERT INTO entries(session_id, ts, kind, platform, persona_id, ext_id, reply_to, test, text, data) VALUES (?, ?, 'reply', ?, ?, ?, ?, ?, ?, ?)",
        sessionId, r.ts, asked?.platform ?? null, r.personaId, r.replyId ?? null, replyTo, asked?.test ?? 0, r.text, JSON.stringify(how));
    }));
  }

  /** The chat line a drafted reply answers, as its draft named it. Kept so the reply's spoken phrases, which start
   *  playing later (or after a restart), name that line. Never guessed from time or order. */
  linkChatReply(replyId: string, chatId: string, platform: string | undefined, at: number): void {
    this.write('chat-reply-link', () => this.db.run(
      'INSERT OR IGNORE INTO chat_reply_links(reply_id, chat_id, platform, at) VALUES (?, ?, ?, ?)', replyId, chatId, platform ?? null, at));
  }

  /**
   * A spoken line: one row per reply, its phrases joined in order. What it answered is whatever its turn named: a
   * mic sentence (`reply_links`), or a chat line (`chat_reply_links`, with that line's platform and test mark);
   * with neither, or with a chat id that has no platform and no single line, `reply_to` is empty. A chat reply already saved by its post (or as not posted) keeps its own text:
   * its phrases are counted in the row's data (`spoken`), never added to the text and never a second row.
   */
  spoken(u: SpokenUtterance, sessionId: string | null): void {
    this.write('spoken', () => this.tx(() => {
      const row = this.db.get<{ id: number; data: string | null }>("SELECT id, data FROM entries WHERE kind = 'reply' AND ext_id = ?", u.replyId);
      if (!row) {
        const mic = this.db.get<{ mic_id: string }>('SELECT mic_id FROM reply_links WHERE reply_id = ?', u.replyId)?.mic_id;
        const chat = mic ? undefined : this.db.get<{ chat_id: string; platform: string | null }>('SELECT chat_id, platform FROM chat_reply_links WHERE reply_id = ?', u.replyId);
        const line = chat ? this.chatLine(chat.chat_id, chat.platform ?? undefined) : undefined;
        const asked = line ? this.db.get<{ platform: string | null; test: number }>(`SELECT platform, test FROM entries WHERE id = ${line.sql}`, ...line.params) : undefined;
        this.db.run(
          "INSERT INTO entries(session_id, ts, kind, platform, persona_id, ext_id, reply_to, test, text, data) VALUES (?, ?, 'reply', ?, ?, ?, ?, ?, ?, ?)",
          sessionId, u.startedAt, asked?.platform ?? chat?.platform ?? null, u.personaId, u.replyId, mic ?? (chat && (asked || !line?.bare) ? chat.chat_id : null), asked?.test ?? 0,
          u.text, JSON.stringify({ via: 'spoken', source: u.source, phrases: u.phraseIndex + 1 }));
        return;
      }
      const data = parseObject(row.data);
      if (data.via === 'chat') {
        if (u.phraseIndex < Number(data.spoken ?? 0)) return; // this phrase is already counted
        this.db.run('UPDATE entries SET data = ? WHERE id = ?', JSON.stringify({ ...data, spoken: u.phraseIndex + 1 }), row.id);
        return;
      }
      if (u.phraseIndex < Number(data.phrases ?? 0)) return; // this phrase is already in the row
      this.db.run("UPDATE entries SET text = text || ' ' || ?, data = ? WHERE id = ?", u.text, JSON.stringify({ ...data, phrases: u.phraseIndex + 1 }), row.id);
    }));
  }

  /** One session digest, already checked (`avatar/streamStats.ts` `checkSummary`), for the session it describes. */
  saveSummary(sessionId: string | null, text: string, at: number): void {
    this.write('summary', () => this.db.run("INSERT INTO stream_summaries(session_id, at, text, kind) VALUES (?, ?, ?, 'digest')", sessionId, at, text));
  }

  /** A session's newest digest, or null (a retired hourly row is never one). A model's words made from chat: its reader fences it. */
  newestSummary(sessionId: string | null): { text: string; at: number } | null {
    return this.db.get<{ text: string; at: number }>(
      "SELECT text, at FROM stream_summaries WHERE session_id IS ? AND kind = 'digest' ORDER BY at DESC, id DESC LIMIT 1", sessionId) ?? null;
  }

  /** A session's digests saved at `sinceAt` or later, newest last: at most `limit`, the newest kept. Fenced by its reader. */
  summariesSince(sessionId: string | null, sinceAt: number, limit: number): Array<{ text: string; at: number }> {
    return this.db.all<{ text: string; at: number }>(
      "SELECT text, at FROM stream_summaries WHERE session_id IS ? AND kind = 'digest' AND at >= ? ORDER BY at DESC, id DESC LIMIT ?",
      sessionId, sinceAt, Math.max(0, Math.floor(limit))).reverse();
  }

  /** The spoken lines that answered a mic sentence, as the turn itself named them. A line already saved is named now;
   *  one that starts playing later finds its link when it is saved. Never guessed from time or order. */
  linkReplies(micId: string, replyIds: readonly string[], at: number): void {
    if (replyIds.length === 0) return;
    this.write('reply-link', () => this.tx(() => {
      for (const id of replyIds) {
        this.db.run('INSERT OR IGNORE INTO reply_links(reply_id, mic_id, at) VALUES (?, ?, ?)', id, micId, at);
        this.db.run("UPDATE entries SET reply_to = ? WHERE kind = 'reply' AND ext_id = ? AND reply_to IS NULL", micId, id);
      }
    }));
  }

  /** A mic sentence: one row per id. A held sentence's later event updates the fate of the same row. Fates only move
   *  forward (wake security read W3): a `heard` post never rewrites a row whose fate is not `heard`, so a sent sentence
   *  keeps its fate, its `wakeId` and its `contextIds`. */
  mic(e: MicSentenceEvent): void {
    this.write('mic', () => {
      // The session it was HEARD in, by the saved spans: its fate can be decided after that stream ended.
      const sessionId = this.db.get<{ id: string }>(
        'SELECT id FROM sessions WHERE started_at <= ? AND (ended_at IS NULL OR ended_at >= ?) ORDER BY started_at DESC LIMIT 1', e.heardAt, e.heardAt)?.id ?? null;
      // A woken ask keeps the wake's id and the heard rows sent as its context (wake mode): data, never columns.
      // A talk-box line keeps its `typed` label (a label only; absent on every spoken line).
      const contextIds = Array.isArray(e.contextIds) ? e.contextIds.filter((id): id is string => typeof id === 'string') : [];
      const data = JSON.stringify({ fate: e.fate, ...(e.reason ? { reason: e.reason } : {}), ...(e.afterHold ? { afterHold: true } : {}), at: e.at,
        ...(typeof e.wakeId === 'string' && e.wakeId ? { wakeId: e.wakeId } : {}), ...(contextIds.length ? { contextIds } : {}),
        ...(e.typed === true ? { typed: true } : {}) });
      this.db.run(
        `INSERT INTO entries(session_id, ts, kind, persona_id, ext_id, text, data) VALUES (?, ?, 'mic', ?, ?, ?, ?)
         ON CONFLICT(kind, ext_id) WHERE ext_id IS NOT NULL AND kind <> 'chat' DO UPDATE SET data = excluded.data
         WHERE json_extract(excluded.data, '$.fate') IS NOT 'heard' OR json_extract(entries.data, '$.fate') IS 'heard'`,
        sessionId, e.heardAt, e.personaId ?? null, e.id, e.text, data);
    });
  }

  /** A stream event (follow, sub, raid, cheer and the rest). Its user is a display name only, so no viewer row is linked. */
  event(a: AlertEvent, sessionId: string | null): void {
    this.write('event', () => {
      let data = JSON.stringify({ kind: a.kind, user: a.user, ...(a.params ? { params: a.params } : {}) });
      if (data.length > DATA_MAX_CHARS) data = JSON.stringify({ kind: a.kind, user: a.user, cut: true });
      this.db.run(
        "INSERT INTO entries(session_id, ts, kind, platform, test, text, data) VALUES (?, ?, 'event', ?, ?, ?, ?)",
        sessionId, a.ts, a.platform, a.test ? 1 : 0, a.kind, data);
    });
  }

  // ── the notes index's writes, and the small values kept beside the record ──

  /**
   * One write of the notes index (`memory/secondBrain/notesIndex.ts`), in one transaction, through the same queue as every
   * other write. True when it is in the file now; false when the file is read only, the write is waiting on a lock,
   * or it failed (counted and logged like any write).
   */
  owned(label: string, run: (db: Db) => void): 'done' | 'waiting' | 'off' {
    if (this.opened.state !== 'ok') { this.skipped++; return 'off'; }
    const job = (): void => this.tx(() => run(this.db));
    if (this.queue.length > 0) { this.enqueue({ label, run: job }); return 'waiting'; }
    try {
      job();
      return 'done';
    } catch (err) {
      if (isBusy(err)) { this.enqueue({ label, run: job }); return 'waiting'; }
      this.fail(label, err);
      throw err; // the caller names the refusal (a protected row); nothing of the transaction was kept
    }
  }

  /**
   * THE USER'S RESET, and the only delete of a protected row there is (`memory/record/schema.ts`, the `protect` triggers).
   * The tables named are emptied in one transaction that holds the reset open for exactly its own length: the flag
   * is set and cleared inside it, so it is never '1' in the file. Returns the rows removed from each table, or null when the file
   * is read only or locked (nothing was removed).
   */
  reset(tables: readonly string[]): Record<string, number> | null {
    if (this.opened.state !== 'ok') return null;
    const known = new Set(this.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
    const removed: Record<string, number> = {};
    try {
      this.tx(() => {
        this.db.run('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', RESET_OPEN_KEY, '1');
        for (const table of tables) {
          if (!known.has(table) || !/^[a-z_]+$/.test(table)) continue;
          removed[table] = this.db.run(`DELETE FROM ${table}`).changes;
        }
        this.db.run('DELETE FROM meta WHERE key = ?', RESET_OPEN_KEY);
      });
    } catch (err) {
      this.fail('reset', err);
      return null;
    }
    return removed;
  }

  /** A small value the daemon keeps beside the record (a pass cursor, the last weekly review). */
  meta(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.write('meta', () => this.db.run('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value));
  }

  // ── the queue ──

  /** The chat line an event names: within its platform when the event says which. With no platform (`bare`), the
   *  line only when exactly one saved line has that id, else none: never the newest, never a guess from the order
   *  lines arrived in. Every bare lookup is counted, so it can be seen how often the platform was not known. */
  private chatLine(id: string, platform: string | undefined): { sql: string; params: string[]; bare: boolean } {
    if (platform) return { sql: "(SELECT id FROM entries WHERE kind = 'chat' AND ext_id = ? AND platform = ?)", params: [id, platform], bare: false };
    this.bareIdLookups++;
    return { sql: ONLY_CHAT, params: [id], bare: true };
  }

  /** Try the waiting lines again, in order. Stops at the first one the lock still refuses. */
  flush(): void {
    while (this.queue.length > 0) {
      const job = this.queue[0]!;
      try {
        job.run();
        this.queue.shift();
      } catch (err) {
        if (isBusy(err)) { this.arm(); return; }
        this.queue.shift();
        this.fail(job.label, err);
      }
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.reportDrops();
  }

  /** The cumulative total, once the queue has drained or the store closes. A dropped write is not always a distinct lost line. */
  private reportDrops(waiting = 0): void {
    if (this.dropped === this.droppedReported && waiting === 0) return;
    this.droppedReported = this.dropped;
    logger.warn({ dropped: this.dropped, waiting }, 'memory store: total writes dropped while the file was locked (a write is not always a distinct line)');
  }

  /** A clean close: what can be written is written, and the file is marked closed cleanly. Never waits on a lock. */
  close(): void {
    try { this.flush(); } catch { /* reported by flush */ }
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.reportDrops(this.queue.length);
    if (this.opened.state === 'ok') {
      try { this.db.run("UPDATE meta SET value = '1' WHERE key = 'clean_close'"); } catch { /* the next open checks the file */ }
    }
    this.db.close();
  }

  /** Close without the clean mark, as a killed daemon would (tests). */
  abandon(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.db.close();
  }

  private write(label: string, run: () => void): void {
    if (this.opened.state === 'read-only') { this.skipped++; return; }
    if (this.queue.length > 0) { this.enqueue({ label, run }); return; }
    try {
      run();
    } catch (err) {
      if (isBusy(err)) { this.enqueue({ label, run }); return; }
      this.fail(label, err);
    }
  }

  private enqueue(job: Job): void {
    if (this.queue.length === 0) logger.warn('the memory file is locked by another program; lines are waiting');
    this.queue.push(job);
    const max = this.opts.queueMax ?? WRITE_QUEUE_MAX;
    while (this.queue.length > max) {
      this.queue.shift();
      this.dropped++;
      if (this.dropped === 1 || this.dropped % DROP_LOG_EVERY === 0) logger.warn({ dropped: this.dropped }, 'memory store queue full; the oldest waiting line was dropped');
    }
    this.arm();
  }

  private arm(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.opts.retryMs ?? WRITE_RETRY_MS);
    this.timer.unref?.();
  }

  /** Counted and logged by its kind and SQLite code only: never the line. */
  private fail(label: string, err: unknown): void {
    this.failed++;
    logger.warn({ write: label, code: errorCode(err), failed: this.failed }, 'memory store write failed');
  }

  private tx<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = run();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* nothing open */ }
      throw err;
    }
  }

  /** A viewer's row and their newest visible lines, newest first; null when Nakama has never seen them. */
  viewerWithRecent(platform: string, key: string, lines: number): {
    viewer: { id: number; platform: string; username: string; displayName: string; firstSeen: number; lastSeen: number; lineCount: number; notes: ViewerNotes | null };
    lines: Array<{ ts: number; text: string }>;
  } | null {
    const v = this.db.get<{ id: number; platform: string; username: string; display_name: string; first_seen: number; last_seen: number; line_count: number; notes: string | null }>(
      'SELECT id, platform, username, display_name, first_seen, last_seen, line_count, notes FROM viewers WHERE platform = ? AND user_key = ?', platform, key);
    if (!v) return null;
    return {
      viewer: { id: v.id, platform: v.platform, username: v.username, displayName: v.display_name, firstSeen: v.first_seen, lastSeen: v.last_seen, lineCount: v.line_count, notes: parseNotes(v.notes) },
      lines: this.db.all<{ ts: number; text: string }>(
        "SELECT ts, text FROM entries WHERE viewer_id = ? AND kind = 'chat' AND hidden = 0 ORDER BY ts DESC, id DESC LIMIT ?", v.id, Math.min(VIEWER_RECALL_MAX_LINES, Math.max(1, lines))),
    };
  }

  /**
   * A viewer's kept count of refused links: 0 when the record has no row for
   * them. Keyed like the viewer row (platform, then the platform user id, else the login), so the same name on two
   * platforms is two counts. Read once per viewer per run, by the chat side's `LinkStrikes`.
   */
  linkStrikes(ev: Pick<ChatEvent, 'platform' | 'userId' | 'username'>): number {
    return this.db.get<{ n: number }>('SELECT link_strikes AS n FROM viewers WHERE platform = ? AND user_key = ?', ev.platform, viewerDbKey(ev))?.n ?? 0;
  }

  /**
   * One more refused link on the viewer's row, for good: no session start or stop touches it. A viewer with no row yet
   * gets one with no line counted (the line itself is the recorder's to save, as the refusal line). A test line is
   * never kept. A number only: no words of the line reach this file from here.
   */
  addLinkStrike(ev: Pick<ChatEvent, 'platform' | 'userId' | 'username' | 'displayName' | 'ts' | 'test'>): void {
    if (ev.test) return;
    this.write('link-strike', () => this.tx(() => {
      const key = viewerDbKey(ev);
      const row = this.db.get<{ id: number }>('SELECT id FROM viewers WHERE platform = ? AND user_key = ?', ev.platform, key);
      if (row) { this.db.run('UPDATE viewers SET link_strikes = link_strikes + 1 WHERE id = ?', row.id); return; }
      const id = this.db.run(
        'INSERT INTO viewers(platform, user_key, user_id, username, display_name, first_seen, last_seen, line_count, session_count, last_session, link_strikes) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, 1)',
        ev.platform, key, ev.userId ?? null, ev.username, ev.displayName, ev.ts, ev.ts).lastInsertRowid;
      this.claimLegacyNote(id, ev.platform, ev.username, ev.userId);
    }));
  }

  /**
   * Is this line the first the viewer ever sent on the channel? True once
   * per viewer, ever: when this line's own write made their row (the recorder runs ahead of the dispatcher on the
   * bus), or, with nothing written for it (the saving switch off), when there is no row: then the row is made now,
   * who and when and no words, as a link strike makes one. A row already there, an old note still waiting for this
   * viewer, a test line, a file that is not open for writing, or a write that is waiting are all "no": never a false
   * first-timer. Keyed like the viewer row (platform, then the platform user id), so a new name is the same viewer.
   */
  firstLine(ev: Pick<ChatEvent, 'id' | 'platform' | 'userId' | 'username' | 'displayName' | 'ts' | 'test'>): boolean {
    if (ev.test || this.opened.state !== 'ok') return false;
    const key = viewerDbKey(ev);
    const made = `${ev.platform}\u0000${key}`;
    const maker = this.madeBy.get(made);
    if (maker !== undefined) { this.madeBy.delete(made); return maker === ev.id; }
    if (this.queue.length > 0) return false; // this line's own write may be the one waiting
    try {
      return this.tx(() => {
        if (this.db.get('SELECT 1 AS x FROM viewers WHERE platform = ? AND user_key = ?', ev.platform, key)) return false;
        if (this.db.get('SELECT 1 AS x FROM legacy_viewer_notes WHERE platform = ? AND legacy_key = ? AND claimed_by IS NULL', ev.platform, viewerKeyOf(ev.username, ev.userId))) return false;
        this.db.run(
          'INSERT INTO viewers(platform, user_key, user_id, username, display_name, first_seen, last_seen, line_count, session_count, last_session) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, NULL)',
          ev.platform, key, ev.userId ?? null, ev.username, ev.displayName, ev.ts, ev.ts);
        return true;
      });
    } catch (err) {
      if (!isBusy(err)) logger.warn({ code: (err as { code?: unknown }).code }, 'first line: the viewer row could not be read or made');
      return false;
    }
  }

  /**
   * A viewer's stored role: 'viewer' when the record has no row for them. Keyed
   * like the viewer row, so a role on one platform is not a role on another. Read by the chat side's link rule only.
   */
  viewerRole(ev: Pick<ChatEvent, 'platform' | 'userId' | 'username'>): ViewerRole {
    const role = this.db.get<{ role: string }>('SELECT role FROM viewers WHERE platform = ? AND user_key = ?', ev.platform, viewerDbKey(ev))?.role;
    return asRole(role);
  }

  /**
   * Set a viewer's role by Nakama's own number, now (never queued: the panel is answered with what the file holds).
   * Null when there is no such viewer. Throws `memory_read_only` on a file opened read only. Only the panel's role
   * route calls this; nothing on the chat side or any model's path does.
   */
  setViewerRole(id: number, role: ViewerRole): ViewerRole | null {
    if (this.opened.state !== 'ok') throw Object.assign(new Error('this memory file is open read only'), { code: 'memory_read_only' });
    if (!(VIEWER_ROLES as readonly string[]).includes(role)) throw Object.assign(new Error('a role is viewer or moderator'), { code: 'bad_role' });
    if (this.db.run('UPDATE viewers SET role = ? WHERE id = ?', role, id).changes === 0) return null;
    return this.db.get<{ role: ViewerRole }>('SELECT role FROM viewers WHERE id = ?', id)?.role ?? null;
  }

  /** Each listed viewer's role and kept strike count, by Nakama's own number (the viewers route's two columns). */
  viewerStanding(ids: readonly number[]): Map<number, { role: ViewerRole; linkStrikes: number }> {
    const out = new Map<number, { role: ViewerRole; linkStrikes: number }>();
    const wanted = ids.filter((id) => Number.isSafeInteger(id));
    if (wanted.length === 0) return out;
    const rows = this.db.all<{ id: number; role: string; link_strikes: number }>(
      `SELECT id, role, link_strikes FROM viewers WHERE id IN (${wanted.map(() => '?').join(', ')})`, ...wanted);
    for (const r of rows) out.set(r.id, { role: asRole(r.role), linkStrikes: r.link_strikes });
    return out;
  }

  /** True once the old viewer notes' first seen and visit count have been copied in. */
  viewerNotesImported(): boolean {
    return this.db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'viewer_notes_imported'")?.value === '1';
  }

  /**
   * The one-time copy from the old notes, in one transaction with its "done" mark. A note is held by its old key
   * until the viewer it belongs to is seen: the old key only FINDS a note, it is never a viewer's identity. Viewers
   * already here claim theirs now. Returns how many notes were copied; 0 when it could not run.
   */
  importViewers(rows: ReadonlyArray<LegacyViewerNote>): number {
    if (this.opened.state !== 'ok' || this.viewerNotesImported()) return 0;
    try {
      this.tx(() => {
        for (const r of rows) {
          this.db.run(
            'INSERT OR IGNORE INTO legacy_viewer_notes(platform, legacy_key, username, display_name, first_seen, last_seen, visits, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            r.platform, r.key, r.username, r.displayName, r.firstSeen, r.lastSeen, r.lines, r.notes ? JSON.stringify(r.notes) : null);
        }
        for (let after = 0; ;) {
          const page = this.db.all<{ id: number; platform: string; user_id: string | null; username: string }>('SELECT id, platform, user_id, username FROM viewers WHERE id > ? ORDER BY id LIMIT ?', after, VIEWER_IMPORT_PAGE);
          for (const v of page) this.claimLegacyNote(v.id, v.platform, v.username, v.user_id ?? undefined);
          if (page.length < VIEWER_IMPORT_PAGE) break; // only a short page ends the import
          after = page[page.length - 1]!.id;
        }
        this.db.run("INSERT INTO meta(key, value) VALUES ('viewer_notes_imported', '1') ON CONFLICT(key) DO UPDATE SET value = '1'");
      });
      return rows.length;
    } catch (err) {
      this.fail('viewer-notes', err);
      return 0;
    }
  }

  /** Give a viewer the old note found by the old key, once: the earlier first seen, the note's visits, its lines. */
  private claimLegacyNote(viewerId: number, platform: string, username: string, userId: string | undefined): boolean {
    const note = this.db.get<{ id: number; first_seen: number; visits: number; notes: string | null }>(
      'SELECT id, first_seen, visits, notes FROM legacy_viewer_notes WHERE platform = ? AND legacy_key = ? AND claimed_by IS NULL', platform, viewerKeyOf(username, userId));
    if (!note) return false;
    this.db.run('UPDATE viewers SET first_seen = MIN(first_seen, ?), line_count = line_count + ?, notes = COALESCE(?, notes) WHERE id = ?', note.first_seen, note.visits, note.notes, viewerId);
    this.db.run('UPDATE legacy_viewer_notes SET claimed_by = ? WHERE id = ?', viewerId, note.id);
    return true;
  }

  private rememberMaker(platform: string, key: string, chatId: string): void {
    this.madeBy.set(`${platform}\u0000${key}`, chatId);
    if (this.madeBy.size > MADE_BY_KEPT) this.madeBy.delete(this.madeBy.keys().next().value!);
  }

  /** The viewer's row, made or brought up to date. Keyed by the platform's user id, else the username. */
  private viewer(ev: ChatEvent, sessionId: string | null): number {
    const key = viewerDbKey(ev);
    const row = this.db.get<{ id: number; last_session: string | null }>('SELECT id, last_session FROM viewers WHERE platform = ? AND user_key = ?', ev.platform, key);
    if (!row) {
      const id = this.db.run(
        'INSERT INTO viewers(platform, user_key, user_id, username, display_name, first_seen, last_seen, line_count, session_count, last_session) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
        ev.platform, key, ev.userId ?? null, ev.username, ev.displayName, ev.ts, ev.ts, sessionId ? 1 : 0, sessionId).lastInsertRowid;
      if (!this.claimLegacyNote(id, ev.platform, ev.username, ev.userId)) this.rememberMaker(ev.platform, key, ev.id);
      return id;
    }
    const newSession = sessionId !== null && row.last_session !== sessionId;
    this.db.run(
      'UPDATE viewers SET username = ?, display_name = ?, last_seen = MAX(last_seen, ?), line_count = line_count + 1, session_count = session_count + ?, last_session = COALESCE(?, last_session) WHERE id = ?',
      ev.username, ev.displayName, ev.ts, newSession ? 1 : 0, sessionId, row.id);
    return row.id;
  }
}

class CorruptFile extends Error {}

/** A viewer's identity in the file: the platform's own user id, unchanged, or the username in its own namespace. */
export function viewerDbKey(ev: Pick<ChatEvent, 'userId' | 'username'>): string {
  return ev.userId ? `id:${ev.userId}` : `name:${ev.username}`;
}

/** What the streamer's old note held about a viewer. `source` is unknown: a streamer's line cannot be told from a model's. */
interface ViewerNotes { known: string[]; notes: string[]; source: 'unknown' }
export interface LegacyViewerNote { platform: string; key: string; username: string; displayName: string; firstSeen: number; lastSeen: number; lines: number; notes: ViewerNotes | null }

function parseNotes(json: string | null): ViewerNotes | null {
  if (!json) return null;
  const v = parseObject(json);
  const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : []);
  return { known: strings(v.known), notes: strings(v.notes), source: 'unknown' };
}

/** The one chat line with this id, when there is exactly one (ids are unique only within a platform). */
const ONLY_CHAT = "(SELECT MIN(id) FROM entries WHERE kind = 'chat' AND ext_id = ? HAVING COUNT(*) = 1)";
/** True when mark row `u` is a later operation than row `m` (`laterMarkOp`, in SQL). Rows with no order of their
 *  own (session '', revision 0) fall back to the order they were written in, among themselves only. */
const LATER_MARK = `((u.session = m.session AND (u.revision > m.revision OR (u.revision = m.revision AND u.id > m.id)))
  OR (u.session <> m.session AND (u.at > m.at OR (u.at = m.at AND u.session > m.session))))`;
/** Viewers read per page by the one-time notes import: the SQL LIMIT and the end-of-import check read this one value. */
export const VIEWER_IMPORT_PAGE = 500;
/** The most recent lines one viewer recall may return, whatever its caller asks for. */
export const VIEWER_RECALL_MAX_LINES = 50;
/** Viewers whose row a chat line just made, remembered until the dispatcher asks `firstLine` of that line. */
const MADE_BY_KEPT = 256;
/** A full queue logs its first dropped line, then one line per this many. */
export const DROP_LOG_EVERY = 100;
const MARKS_PAGE = 1000;
/** Open sessions read per pass at start; the recorder asks again until none is left open that should not be. */
const OPEN_SESSIONS_PAGE = 50;
/** How many recent chat lines the door remembers. A line's two arrivals are a moment apart. */
const RECENT_CHAT_MAX = 4096;

/** Rename a damaged file (and its two helpers) beside itself. Nothing is deleted. */
function moveAside(path: string, at: number): string {
  const base = path.replace(/\.db$/i, '');
  const target = `${base}.corrupt-${fileStamp(at)}.db`;
  renameSync(path, target);
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(path + suffix)) { try { renameSync(path + suffix, target + suffix); } catch { /* left beside it */ } }
  }
  return target;
}

function parseList(json: string): string[] {
  try { const v: unknown = JSON.parse(json); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}

function parseObject(json: string | null): Record<string, unknown> {
  try { const v: unknown = JSON.parse(json ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; }
}
