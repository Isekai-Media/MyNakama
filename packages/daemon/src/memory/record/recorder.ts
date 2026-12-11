/**
 * The recorder: the one bus listener that saves what happens. It runs in the daemon, before or
 * after a CLI and never inside one, so which brain answered changes nothing it writes. It only writes; the one
 * read it makes is the marks in force at start, by Nakama's own mark ids.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import type { EventBus } from '../../core/eventBus.js';
import type { ChatHiddenMark, DaemonEvent, StreamSession } from '../../core/events.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import type { VisibilityAudit } from '../../stream/chat/store.js';
import type { ViewerRecord } from '../viewers/types.js';
import { importViewerNotes, viewerRecall } from './viewerRecall.js';
import { checkSummary } from '../../avatar/streamStats.js';
import { SPOKEN_UTTERANCE_TOPIC } from '../../voice/utterance.js';
import { logger } from '../../core/logger.js';
import { MIN_NODE, nodeSupportsStore } from './engine.js';
import { MemoryReader } from './reader.js';
import { MemoryDb, type MarkOrder, type MemoryDbStatus } from './store.js';
import { withoutLinkWords, type KeptLinkStrikes, type StoredRoles } from '../../stream/chat/linkStrikes.js';
import type { ViewerRole } from '@nakama/contracts/memory';

/**
 * A session left open by a daemon that stopped is resumed when its last saved row is this recent; otherwise it is
 * closed at that row's time. Chosen, not measured.
 */
export const RESUME_WINDOW_MS = 15 * 60_000;

interface RecorderDeps {
  bus: EventBus;
  db: MemoryDb;
  /** The session a line said now belongs to (`memory/record/session.ts`). */
  sessions: { current(): Pick<StreamSession, 'id'> | null };
  /** False while the streamer has the saving of what is said turned off (R5). Absent = on. Read on every event.
   *  It stops the words only: sessions and the hidden marks on saved lines are still written. */
  saving?: () => boolean;
  /** False while lines heard but not said to the companion are not kept (desktop mode's "Save everything heard",
   *  `memory/record/location.ts` heardSaving). A mic sentence whose fate is `heard` is then not written; a held one that is
   *  later sent is written by that later event. Absent = kept. */
  savingHeard?: () => boolean;
}

export class Recorder {
  private readonly unsubscribe: () => void;
  private db: MemoryDb;
  constructor(private readonly deps: RecorderDeps) {
    this.db = deps.db;
    this.unsubscribe = deps.bus.subscribe((event) => this.on(event));
  }

  /** Save into another file from now on (the file was moved). */
  use(db: MemoryDb): void {
    this.db = db;
  }

  dispose(): void {
    this.unsubscribe();
  }

  private on(event: DaemonEvent): void {
    const db = this.db;
    const session = (): string | null => this.deps.sessions.current()?.id ?? null;
    // Never words, so never stopped by the switch: when a stream ran, and which saved lines are hidden.
    switch (event.type) {
      case 'stream.session.started': db.startSession(event.session); return;
      case 'stream.session.stopped': db.stopSession(event.session, event.stoppedAt); return;
      case 'stream.session.updated': db.updateSession(event.session, event.live); return;
      case 'chat.hidden': db.setHidden(event.lines ?? event.ids.map((id) => ({ id })), true); return;
      case 'chat.restored': db.setHidden(event.chats.map((c) => ({ id: c.id, platform: c.platform })), false); return;
      default: break;
    }
    if (this.deps.saving?.() === false) return; // saving is off: nothing that was said is written
    switch (event.type) {
      // A line that carries a link is kept as who, where and when, with the refusal in place of its words.
      case 'chat.message': db.chat(withoutLinkWords(event.chat), session()); return;
      case 'reply.working': if (event.trigger === 'mention') db.setMention(event.chatId, event.platform); return;
      // A drafted reply's id names the chat line it answers, so its spoken phrases can name that line too.
      case 'reply.draft': if (event.replyId) db.linkChatReply(event.replyId, event.chatId, event.platform, event.ts); return;
      case 'reply.sent': db.chatReply(event, session()); return;
      // A drafted reply withheld at the send rides the skip or the failure that withheld it, and is saved as not
      // posted under that event's own reason. A skip or failure that carries none saves nothing.
      case 'reply.skipped':
      case 'reply.failed':
        if (event.unposted) db.chatReply({ ts: event.ts, personaId: event.personaId, chatId: event.chatId, ...event.unposted, notPosted: event.reason }, session());
        return;
      case SPOKEN_UTTERANCE_TOPIC: db.spoken(event, session()); return;
      case 'mic.sentence':
        if (event.fate === 'heard' && this.deps.savingHeard?.() === false) return;
        db.mic(event);
        if (event.replyIds?.length) db.linkReplies(event.id, event.replyIds, event.at);
        return;
      case 'alert': db.event(event, session()); return;
      // (The hide and the unhide themselves are saved by the chat store's trail, saveMark.)
      default: return;
    }
  }
}

/**
 * At start: the newest session the last daemon left open is handed back to the tracker when its last row is
 * recent, so a restart mid-stream carries on in the same session. Every other open session is closed at its last
 * row's time. Returns the resumed session, or null.
 */
export function resumeSession(
  db: MemoryDb,
  tracker: { resume(session: StreamSession, lastActivity: number, live?: readonly string[]): void },
  now: number = Date.now(),
): StreamSession | null {
  let resumed: StreamSession | null = null;
  // Every session left open is looked at, a page at a time: none is left open but the one resumed.
  for (let seen = ''; ;) {
    const open = db.openSessions().filter((o) => o.session.id !== resumed?.id);
    const ids = open.map((o) => o.session.id).join(',');
    if (open.length === 0 || ids === seen) break; // nothing left, or the closes did not land (a locked file): stop asking
    seen = ids;
    for (const { session, live, lastActivity } of open) {
      if (!resumed && now - lastActivity <= RESUME_WINDOW_MS) {
        resumed = session;
        tracker.resume(session, lastActivity, live);
      } else {
        db.stopSession(session, lastActivity);
      }
    }
  }
  return resumed;
}

/** The session a stream summary describes: decided when its digest is requested, never when it is answered. */
interface SummaryOwner {
  readonly sessionId: string | null;
}

export interface Recording {
  reader: MemoryReader;
  /** The file's writer now (it changes when the file is moved): the notes index writes through it (`MemoryDb.owned`). */
  store(): MemoryDb;
  status(): MemoryDbStatus;
  /** Try the writes waiting on a locked file again, now. */
  flush(): void;
  /** The chat store's saver: every accepted line, hidden ones marked. */
  saveChat(event: ChatEvent, hidden: boolean): void;
  /** One hide or unhide, written now. True only when it is in the file (never queued); the mark keeper handles false. */
  saveMark(record: VisibilityAudit): boolean;
  /** The hides in force, for the chat store at start. */
  activeMarks(): Array<Omit<ChatHiddenMark, 'buffered'>>;
  /** The newest saved operation for one mark, by the order it carries: what a record still kept aside is weighed against. */
  latestMark(markId: string): MarkOrder | null;
  /** Each viewer's kept count of refused links, in the file saving goes to
   *  now. Kept whatever the saving switch says: a count, never words. */
  linkStrikes: KeptLinkStrikes;
  /** Each viewer's role, in the file saving goes to now: `role` is what the link
   *  rule reads; `set` is the panel's role route's alone; `standing` is the viewers route's two columns. */
  viewerRoles: ViewerRoles;
  /** Is this the viewer's first line on the channel, ever (the First-time chatter alert)? `MemoryDb.firstLine`. */
  firstLine(chat: ChatEvent): boolean;
  /** What the `[viewer]` block is built from. Viewer text: it reaches a prompt only through the block's fence. */
  viewerRecall(chat: ChatEvent): ViewerRecord | null;
  /** Whose summary a digest asked for now would be: the session running at this moment (none between streams).
   *  Taken when the digest request is built, and handed back to `saveSummary` with its answer. */
  summaryOwner(): SummaryOwner;
  /** Save the data CLI's stream summary under the owner its request was built for, after checking it (a length
   *  bound, the persona's markers defanged). Never the session running when the answer arrives. False when nothing
   *  was worth saving. */
  saveSummary(reply: string, owner: SummaryOwner, markers?: { open?: string; close?: string; skip?: string }, maxChars?: number): boolean;
  /** The running session's newest summary, or null (also when no session is running). Its reader fences it. */
  newestSummary(): { text: string; at: number } | null;
  /** A session's digests from `sinceAt` on, newest last, at most `limit` (`ASK-MEMORY recent`). Its reader fences them. */
  summariesSince(sessionId: string | null, sinceAt: number, limit: number): Array<{ text: string; at: number }>;
  /** The one-time copy of the old viewer notes' first seen and visit count. */
  importViewerNotes(viewersDir: string): ReturnType<typeof importViewerNotes>;
  /**
   * Move the store to `path` (R5): SQLite's own online backup makes the copy while saving goes on, then saving
   * switches to the copy. The old file is left in place, closed cleanly, never deleted. A file already at `path`
   * is never replaced (`code: 'memory_file_exists'`). `commit` runs after the copy and before the switch (the
   * setting is saved there); if it throws, the copy just made is removed and saving stays where it was.
   */
  moveTo(path: string, commit?: () => Promise<void>): Promise<void>;
  close(): void;
}

/** A viewer's stored role: read by the link rule, set by the panel's route only, listed beside each viewer. */
export interface ViewerRoles extends StoredRoles {
  /** Null when there is no such viewer; throws `memory_read_only` on a read-only file. */
  set(id: number, role: ViewerRole): ViewerRole | null;
  standing(ids: readonly number[]): Map<number, { role: ViewerRole; linkStrikes: number }>;
}

/**
 * The daemon's one call at start: open the file, resume a session left open, and start saving. It returns null,
 * with the reason logged, when this Node is too old or the file cannot be opened: the daemon then runs with no
 * memory store rather than not at all.
 */
export function startRecording(opts: {
  path: string;
  bus: EventBus;
  sessions: RecorderDeps['sessions'] & { resume(session: StreamSession, lastActivity: number, live?: readonly string[]): void };
  nodeVersion?: string;
  busyTimeoutMs?: number;
  /** False while the saving of what is said is off (R5). Absent = on. */
  saving?: () => boolean;
  /** False while heard-but-not-said lines are not kept (desktop mode). Absent = kept. */
  savingHeard?: () => boolean;
}): Recording | null {
  if (!nodeSupportsStore(opts.nodeVersion)) {
    logger.error({ node: opts.nodeVersion ?? process.versions.node, needs: MIN_NODE.join('.') }, 'memory store is off: this Node is too old for its built-in SQLite');
    return null;
  }
  const saving = (): boolean => opts.saving?.() !== false;
  let db: MemoryDb;
  try {
    db = MemoryDb.open({ path: opts.path, busyTimeoutMs: opts.busyTimeoutMs });
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'memory store is off: the file could not be opened');
    return null;
  }
  const status = db.status();
  if (status.notice) logger.warn({ state: status.state }, status.notice);
  if (status.state === 'ok') resumeSession(db, opts.sessions);
  const recorder = new Recorder({ bus: opts.bus, db, sessions: opts.sessions, saving, savingHeard: opts.savingHeard });
  let reader = new MemoryReader(db.db);
  let moving = false;
  return {
    get reader() { return reader; },
    store: () => db,
    status: () => db.status(),
    flush: () => db.flush(),
    saveChat: (event, hidden) => { if (saving()) db.chat(event, opts.sessions.current()?.id ?? null, hidden); },
    saveMark: (r) => db.markNow({ at: r.at, action: r.action, markId: r.markId, scope: r.scope, chatEventId: r.chatEventId, platform: r.platform, userId: r.userId, control: r.reportedControl, session: r.session, revision: r.revision }),
    activeMarks: () => db.activeMarks(),
    latestMark: (markId) => db.latestMark(markId),
    linkStrikes: { count: (chat) => db.linkStrikes(chat), add: (chat) => db.addLinkStrike(chat) },
    firstLine: (chat) => db.firstLine(chat),
    viewerRoles: { role: (chat) => db.viewerRole(chat), set: (id, role) => db.setViewerRole(id, role), standing: (ids) => db.viewerStanding(ids) },
    viewerRecall: (chat) => viewerRecall(db, chat),
    summaryOwner: () => ({ sessionId: opts.sessions.current()?.id ?? null }),
    saveSummary: (reply, owner, markers, maxChars) => {
      const checked = saving() ? checkSummary(reply, markers, maxChars) : null; // a summary is made of what was said
      if (!checked) return false;
      db.saveSummary(owner.sessionId, checked, Date.now());
      return true;
    },
    newestSummary: () => {
      const session = opts.sessions.current()?.id;
      return session ? db.newestSummary(session) : null;
    },
    summariesSince: (sessionId, sinceAt, limit) => db.summariesSince(sessionId, sinceAt, limit),
    importViewerNotes: (viewersDir) => importViewerNotes(db, viewersDir),
    moveTo: async (path, commit) => {
      const refuse = (code: string, message: string): Error => Object.assign(new Error(message), { code });
      if (moving) throw refuse('memory_move_running', 'the memory file is already being moved');
      if (db.status().state !== 'ok') throw refuse('memory_read_only', 'this memory file is open read only and cannot be moved');
      if (existsSync(path)) throw refuse('memory_file_exists', 'a file is already there; it was not replaced');
      moving = true;
      let next: MemoryDb | undefined;
      try {
        mkdirSync(dirname(path), { recursive: true });
        db.flush(); // what was waiting on a lock is written before the copy when it can be
        await db.db.backup(path);
        next = MemoryDb.open({ path, busyTimeoutMs: opts.busyTimeoutMs });
        await commit?.();
      } catch (err) {
        try { next?.abandon(); } catch { /* not open */ }
        // Only the copy this call just made (nothing was at `path` before it): the file in use is untouched.
        for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
        throw err;
      } finally {
        moving = false;
      }
      const old = db;
      db = next;
      reader = new MemoryReader(next.db);
      recorder.use(next);
      old.close();
      logger.info('the memory file was moved; the old file is left in place');
    },
    close: () => { recorder.dispose(); db.close(); },
  };
}
