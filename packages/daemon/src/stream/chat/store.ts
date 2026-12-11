import { randomUUID } from 'node:crypto';
import type { ChatEvent } from './types.js';
import { logger } from '../../core/logger.js';
import type { ChatHiddenEvent, ChatHiddenMark, ChatRestoredEvent, ChatVisibility, ChatVisibilityControl, ChatVisibilityDetail } from '../../core/events.js';
import { SpamFlagger } from './spamFlag.js';

const RING_CAPACITY = 500;
const DEDUPE_WINDOW = 64;
/** A viewer's name in a log line is cut to this many characters. */
export const LOG_NAME_MAX = 64;

/** A viewer's name as a log field: short, with every control, format and direction character made a `?`, so a name
 *  can never repaint a console or pass for a second line. */
function logName(name: string): string {
  return [...String(name)].slice(0, LOG_NAME_MAX).map((ch) => (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(ch) ? '?' : ch)).join('');
}

/** One hide or unhide, as its trail keeps it: Nakama's own ids only, never a viewer's name or words. */
export interface VisibilityAudit {
  at: number;
  session: string;
  revision: number;
  action: 'hide' | 'unhide';
  markId: string;
  scope: 'line' | 'user';
  chatEventId: string;
  platform: ChatEvent['platform'];
  userId?: string;
  reportedControl: ChatVisibilityControl;
}

interface ChatStoreDeps {
  /** No longer read: the store writes no file since the one memory store (it stays so older call sites still typecheck). */
  sessionsDir?: string;
  /** Every accepted line, once, with whether it is hidden: the memory store's saver. */
  onAccepted?: (event: ChatEvent, hidden: boolean) => void;
  /** Where a hide or unhide is kept so it survives a restart. `false` (or a throw) means it could not be kept: the
   *  change still takes effect, and its event says `persisted: false`. */
  audit?: (record: VisibilityAudit) => boolean | void | Promise<boolean | void>;
  /** The older form of `audit`, kept for its callers; the path is always empty. */
  appendVisibility?: (path: string, record: unknown) => Promise<void>;
}

type VisibilityError = { error: 'not_found' | 'user_id_unavailable' };
/** Set only when the change could not be written anywhere: in force now, gone after a restart. */
const unkept = (kept: boolean): { persisted?: false } => (kept ? {} : { persisted: false });
type StoredMark = Omit<ChatHiddenMark, 'buffered'>;

/**
 * In-memory rolling buffer of recent chat events. Used by the UI's live
 * Chat page and the /api/chat history endpoint. Every accepted event is
 * handed once to `onAccepted` (the memory store); this class writes no file.
 *
 * Dedupes by event.id within the last `DEDUPE_WINDOW` entries — protects
 * against SB or platform sources re-emitting the same chat (rare, but it
 * happens with multi-account Twitch wiring).
 */
export class ChatStore {
  private ring: ChatEvent[] = [];
  // Uncapped session marks: only explicit hides naming ring rows grow these sets, never incoming viewer rows.
  private hiddenIds = new Set<string>();
  private hiddenUsers = new Set<string>();
  private held: ChatEvent[] = [];
  private marks = new Map<string, StoredMark>();
  private session = randomUUID();
  private revision = 0;
  private mutations: Promise<unknown> = Promise.resolve();
  private spam = new SpamFlagger();

  constructor(private deps: ChatStoreDeps = {}) {}

  /** The hides in force when the daemon last stopped, given back at start by Nakama's own mark ids. */
  restoreMarks(marks: readonly StoredMark[]): void {
    for (const mark of marks) {
      if (this.marks.has(mark.id)) continue;
      if (mark.scope === 'user' && !mark.userId) continue;
      this.marks.set(mark.id, { ...mark });
      if (mark.scope === 'user') this.hiddenUsers.add(JSON.stringify([mark.platform, mark.userId]));
      else this.hiddenIds.add(mark.chatEventId);
    }
  }

  /** Returns true if the event was accepted, false if it was a duplicate. */
  push(event: ChatEvent): boolean {
    if (this.held.slice(-DEDUPE_WINDOW).some(row => row.id === event.id)) {
      logger.warn({ id: event.id, platform: event.platform, held: true }, 'chat dedupe — duplicate id of a hidden line dropped');
      return false;
    }
    const start = Math.max(0, this.ring.length - DEDUPE_WINDOW);
    for (let i = this.ring.length - 1; i >= start; i--) {
      if (this.ring[i]?.id === event.id) {
        logger.warn({ id: event.id, platform: event.platform }, 'chat dedupe — duplicate id dropped');
        return false;
      }
    }
    // The bus publishes this same accepted object; outside flags are never authoritative.
    event.flags = this.spam.flags(event, this.ring);
    const hidden = this.isHidden(event);
    if (!hidden) {
      this.ring.push(event);
      if (this.ring.length > RING_CAPACITY) this.ring.shift();
    } else {
      // A hidden flood must never evict visible history. Undo retains at most one extra ring.
      this.held.push(event);
      if (this.held.length > RING_CAPACITY) this.held.shift();
    }
    // The session log's one line per chat line: who, which line, when. Never the words (the record keeps those).
    logger.info(
      { evt: 'chat.arrived', user: logName(event.username), id: event.id, at: event.ts, platform: event.platform, ...(hidden ? { hidden: true } : {}), ...(event.test ? { test: true } : {}) },
      'a chat line arrived',
    );
    try {
      this.deps.onAccepted?.(event, hidden);
    } catch {
      logger.warn({ id: event.id }, 'chat line could not be handed to the memory store');
    }
    return true;
  }

  /** A line refused before the store (the chat module is off): one session-log line with the reason, never the words. */
  refused(event: ChatEvent, why: string): void {
    logger.info({ evt: 'chat.dropped', why, user: logName(event.username), id: event.id, platform: event.platform }, 'a chat line was dropped before the store');
  }

  recent(limit = RING_CAPACITY): ChatEvent[] {
    return this.ring.filter(event => !this.isHidden(event)).slice(-limit);
  }

  isHidden(event: ChatEvent): boolean {
    return this.hiddenIds.has(event.id) || (!!event.userId && this.hiddenUsers.has(JSON.stringify([event.platform, event.userId])));
  }

  /** A mark is saved through `audit` (the memory store), so it is still in force after a restart. */
  hide(id: string, scope: 'line' | 'user', control: ChatVisibilityControl = 'local-api'): Promise<ChatHiddenEvent | VisibilityError> {
    return this.serialize(async () => {
      const target = this.retained().find(event => event.id === id);
      if (!target) return { error: 'not_found' };
      if (scope === 'user' && !target.userId) return { error: 'user_id_unavailable' };
      const existing = [...this.marks.values()].find(mark => mark.scope === scope && (scope === 'line'
        ? mark.chatEventId === id : mark.platform === target.platform && mark.userId === target.userId));
      const mark: StoredMark = existing ?? { id: randomUUID(), scope, chatEventId: id, platform: target.platform,
        ...(scope === 'user' ? { userId: target.userId! } : {}), at: Date.now(), reportedControl: control };
      // Moderation never depends on memory: the hide takes effect whether or not its mark could be kept.
      let kept = true;
      if (!existing) {
        kept = await this.audit('hide', mark, control);
        this.marks.set(mark.id, mark);
        this.revision++;
      }
      const user = scope === 'user' ? { platform: target.platform, userId: target.userId! } : undefined;
      if (user) this.hiddenUsers.add(JSON.stringify([user.platform, user.userId]));
      else this.hiddenIds.add(id);
      const ids = user ? this.retained().filter(event => event.platform === user.platform && event.userId === user.userId).map(event => event.id) : [id];
      // A message id is unique only within its platform; every line of one hide is on the target's.
      const lines = ids.map(lineId => ({ id: lineId, platform: target.platform }));
      return { type: 'chat.hidden', ids, lines, ...(user ? { user } : {}), visibility: this.visibility(), ...unkept(kept) };
    });
  }

  unhide(markId: string, control: ChatVisibilityControl = 'local-api'): Promise<ChatRestoredEvent | VisibilityError> {
    return this.serialize(async () => {
      const mark = this.marks.get(markId);
      if (!mark) return { error: 'not_found' };
      const kept = await this.audit('unhide', mark, control);
      const retained = this.retained();
      const hiddenBefore = new Set(retained.filter(row => this.isHidden(row)).map(row => row.id));
      this.marks.delete(markId);
      if (mark.scope === 'line') this.hiddenIds.delete(mark.chatEventId);
      else this.hiddenUsers.delete(JSON.stringify([mark.platform, mark.userId]));
      const chats = retained.filter(row => hiddenBefore.has(row.id) && !this.isHidden(row));
      this.ring = this.unique([...this.ring, ...chats]).slice(-RING_CAPACITY);
      this.held = this.held.filter(row => this.isHidden(row));
      this.revision++;
      return { type: 'chat.restored', chats, visibility: this.visibility(), ...unkept(kept) };
    });
  }

  visibility(detail?: false): ChatVisibility;
  visibility(detail: true): ChatVisibilityDetail;
  visibility(detail: boolean): ChatVisibility | ChatVisibilityDetail;
  visibility(detail = false): ChatVisibility | ChatVisibilityDetail {
    const retained = this.retained();
    return { session: this.session, revision: this.revision, events: this.recent(),
      marks: [...this.marks.values()].map(mark => {
        const row = retained.find(event => mark.scope === 'line' ? event.id === mark.chatEventId
          : event.platform === mark.platform && event.userId === mark.userId);
        return { ...mark, buffered: !!row, ...(detail && row ? { displayName: row.displayName || row.username, preview: row.message } : {}) };
      }) };
  }

  private unique(rows: ChatEvent[]): ChatEvent[] {
    return [...new Map(rows.map(row => [row.id, row])).values()].sort((a, b) => a.ts - b.ts);
  }

  private retained(): ChatEvent[] { return this.unique([...this.ring, ...this.held]); }

  private serialize<T>(run: () => Promise<T>): Promise<T> {
    const next = this.mutations.then(run);
    this.mutations = next.catch(() => {});
    return next;
  }

  private async audit(action: 'hide' | 'unhide', mark: StoredMark, control: ChatVisibilityControl): Promise<boolean> {
    const at = Date.now();
    // Explicit projection: no viewer names, messages or arbitrary request fields in this trail.
    const record: VisibilityAudit = { at, session: this.session, revision: this.revision + 1, action, markId: mark.id,
      scope: mark.scope, chatEventId: mark.chatEventId, platform: mark.platform, ...(mark.userId ? { userId: mark.userId } : {}), reportedControl: control };
    try {
      if (this.deps.audit) return (await this.deps.audit(record)) !== false;
      else if (this.deps.appendVisibility) await this.deps.appendVisibility('', record);
      return true;
    } catch {
      logger.warn('a hide or unhide could not be kept; it is in force now and will not survive a restart');
      return false;
    }
  }

  size(): number {
    return this.ring.length;
  }
}
