/**
 * The conversation brain's questions of the memory file (the one-brain path). Read only.
 *
 * - The request is one fixed line the brain writes as its whole reply. Only the asks listed here parse; a viewer
 *   name is a login shape, a session is "last" or a real calendar date, and nothing else. There is no path, no SQL
 *   and no free text in a request.
 * - The read goes through the paged reader (`record/reader.ts`) with bound values, so a name is matched as text.
 *   An earlier session is read by an injected reader (`record/sessionHistory.ts`, the deep-history contract).
 * - What comes back is capped by the named limits below, and the newest lines are the ones kept. It is saved text:
 *   the caller fences it before a prompt.
 * - A hidden line and a test line are never given.
 */
import { PAGE_MAX, type MemoryEntry, type MemoryReader, type MemoryViewer } from './record/reader.js';
import { isSystemManipulationAttempt } from '../stream/chat/promptGuard.js';
import { DIGEST_MAX_CHARS } from '@nakama/contracts/secondBrain';

/** A viewer's latest lines handed back. */
export const MEMORY_VIEWER_LINES_MAX = 10;
/** The streamer's sentences and the companion's replies handed back for "earlier". */
export const MEMORY_EARLIER_LINES_MAX = 24;
/** The lines of an earlier session handed back (the reader's own cap, `SESSION_HISTORY_LINES_MAX`), after the heading. */
const MEMORY_SESSION_LINES_MAX = 40;
/** One line of a result, after its time and speaker. */
export const MEMORY_LINE_MAX_CHARS = 240;
/** A viewer's result and "earlier", whatever the ask. */
export const MEMORY_RESULT_MAX_LINES = 30;
/** The whole fenced result in a prompt (the caller passes it to the fence). */
export const MEMORY_RESULT_MAX_CHARS = 4_000;
/** Left of `MEMORY_RESULT_MAX_CHARS` for the fence's own tags and what the escape adds to a line. */
const MEMORY_RESULT_FENCE_ROOM = 200;
/** "Earlier" looks back this far in the running session. */
const MEMORY_EARLIER_WINDOW_MS = 4 * 60 * 60 * 1000;
/**
 * Pages of the record read for one "earlier" (200 rows each, newest first): the bound on the work of one ask. The
 * reader has no read of one kind of row, so chat rows are read and passed over: 8,000 rows is four hours of chat
 * at 33 lines a minute.
 */
const MEMORY_EARLIER_SCAN_PAGES = 40;
/** "Recent" reads the running session's digests saved this far back. */
export const MEMORY_RECENT_WINDOW_MS = 30 * 60_000;
/** The most digests "recent" hands back: one every ten minutes at the floor is three; the rest is room. */
export const MEMORY_RECENT_DIGESTS_MAX = 6;
/** One digest's line: its time and a whole digest (`DIGEST_MAX_CHARS`), never cut at a chat line's length. */
const MEMORY_RECENT_LINE_MAX_CHARS = DIGEST_MAX_CHARS + 20;
/** What "recent" answers when no digest of the last half hour is saved (or none can be read). */
export const MEMORY_RECENT_NONE = 'no summary of the last half hour is saved yet: say so in one short sentence';
/** Pages of a viewer's lines read to find `MEMORY_VIEWER_LINES_MAX` visible ones. */
const VIEWER_SCAN_PAGES = 3;
/** Pages of names that HOLD the asked name read to find the ones that ARE it (200 names each). */
const MEMORY_VIEWER_MATCH_PAGES = 10;

export type SessionSelector = { kind: 'last' } | { kind: 'date'; date: string };

/** The allowlist: every ask the brain can make. */
export type MemoryAsk = { ask: 'viewer'; username: string } | { ask: 'earlier' } | { ask: 'recent' } | { ask: 'session'; selector: SessionSelector };

const ASK_WORD = 'ASK-MEMORY';
/** The marker anywhere in a text, as a word of its own: at the start, after other words, or on a later line. */
const ASK_SHAPE = /(?:^|[^a-z0-9_-])ask-memory\b/i;
const VIEWER_ASK = /^ASK-MEMORY viewer @?([A-Za-z0-9_]{1,64})$/;
const EARLIER_ASK = /^ASK-MEMORY earlier$/;
const RECENT_ASK = /^ASK-MEMORY recent$/;
const SESSION_LAST_ASK = /^ASK-MEMORY session last$/;
const SESSION_DATE_ASK = /^ASK-MEMORY session (\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` when the three numbers are a day that exists, else null. */
function realDate(y: string, m: string, d: string): string | null {
  const on = new Date(Number(y), Number(m) - 1, Number(d));
  const real = on.getFullYear() === Number(y) && on.getMonth() === Number(m) - 1 && on.getDate() === Number(d) && Number(y) >= 1970;
  return real ? `${y}-${m}-${d}` : null;
}

/** The brain's whole reply as a request, or null: one line, fixed words, one of the listed asks. */
export function parseMemoryAsk(reply: string): MemoryAsk | null {
  const line = (reply ?? '').trim();
  if (!line.startsWith(ASK_WORD) || /[\r\n]/.test(line)) return null;
  if (EARLIER_ASK.test(line)) return { ask: 'earlier' };
  if (RECENT_ASK.test(line)) return { ask: 'recent' };
  if (SESSION_LAST_ASK.test(line)) return { ask: 'session', selector: { kind: 'last' } };
  const dated = SESSION_DATE_ASK.exec(line);
  if (dated) {
    const date = realDate(dated[1]!, dated[2]!, dated[3]!);
    return date ? { ask: 'session', selector: { kind: 'date', date } } : null;
  }
  const viewer = VIEWER_ASK.exec(line);
  return viewer ? { ask: 'viewer', username: viewer[1]!.toLowerCase() } : null;
}

/** Text that holds the request marker anywhere, valid or not: never spoken and never posted. */
export function isMemoryAskShaped(text: string): boolean {
  return ASK_SHAPE.test(text ?? '');
}

/** The part of the reader an ask may use: four paged reads. */
type MemorySource = Pick<MemoryReader, 'findViewers' | 'viewerEntries' | 'since' | 'newestId'>;

/**
 * The reader of an earlier session, in the deep-history contract's signature (`record/sessionHistory.ts`): the
 * streamer's sentences and the spoken replies of one session, oldest first, already capped; null when there is no
 * such session. `R` is the reader it is handed, the same one this module reads through.
 */
export type SessionHistoryRead<R> = (
  reader: R,
  selector: SessionSelector,
  opts: { now: Date; currentSessionId?: string },
) => Promise<{ sessionId: string; startedAt: string; lines: string[] } | null>;

/** What a session ask is answered while no reader of earlier sessions is wired, or when its read fails. */
export const SESSIONS_UNAVAILABLE = 'earlier sessions are not available yet: say so in one short sentence';

interface MemoryAskDeps<R> {
  /** Absent until `record/sessionHistory.ts` is wired in `index.ts`: a session ask then answers `SESSIONS_UNAVAILABLE`. */
  sessionHistory?: SessionHistoryRead<R>;
  /** One word for the log when a session ask could not be read (`session-history-unwired`, `session-history-failed`). */
  note?: (why: 'session-history-unwired' | 'session-history-failed') => void;
  /** The session digests (`MemoryDb.summariesSince`): a session's, saved from `sinceAt` on, newest last. Absent: "recent"
   *  answers `MEMORY_RECENT_NONE`. A read of the record only: no data-CLI call is made for it. */
  digests?: (sessionId: string | null, sinceAt: number) => ReadonlyArray<{ text: string; at: number }>;
}

const two = (n: number): string => String(n).padStart(2, '0');
const day = (ts: number): string => { const d = new Date(ts); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const minute = (ts: number): string => { const d = new Date(ts); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const second = (ts: number): string => `${minute(ts)}:${two(new Date(ts).getSeconds())}`;
const oneLine = (line: string, max = MEMORY_LINE_MAX_CHARS): string => line.replace(/\s+/g, ' ').trim().slice(0, max);
const visible = (e: MemoryEntry): boolean => !e.hidden && !e.test;

/**
 * `head` then the newest of `lines` that fit: at most `maxLines` of them, and the whole no longer than the fence
 * can hold. The oldest lines give way, so the fence's own cut never takes the newest.
 */
function newestThatFit(head: readonly string[], lines: readonly string[], maxLines: number, lineMax = MEMORY_LINE_MAX_CHARS): string[] {
  const first = head.map((l) => oneLine(l));
  let room = MEMORY_RESULT_MAX_CHARS - MEMORY_RESULT_FENCE_ROOM - first.reduce((n, l) => n + l.length + 1, 0);
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0 && kept.length < maxLines; i--) {
    const line = oneLine(lines[i]!, lineMax);
    if (line.length + 1 > room) break;
    room -= line.length + 1;
    kept.unshift(line);
  }
  return [...first, ...kept];
}

/**
 * Answer one ask from the record: plain lines, oldest first, inside the named caps. `sessionId` is the running
 * stream session (null when none). Null is never returned here: "nothing found" is a line that says so.
 */
export async function answerMemoryAsk<R extends MemorySource>(
  source: R, ask: MemoryAsk, at: { sessionId: string | null; now: number }, deps: MemoryAskDeps<R> = {},
): Promise<string[]> {
  if (ask.ask === 'session') return sessionLines(source, ask.selector, at, deps);
  if (ask.ask === 'earlier') return newestThatFit([], earlierLines(source, at), MEMORY_EARLIER_LINES_MAX);
  if (ask.ask === 'recent') {
    const rows = deps.digests?.(at.sessionId, at.now - MEMORY_RECENT_WINDOW_MS) ?? [];
    const lines = rows.slice(-MEMORY_RECENT_DIGESTS_MAX).map((r) => `[${minute(r.at)}] summary: ${r.text}`);
    return lines.length ? newestThatFit([], lines, MEMORY_RECENT_DIGESTS_MAX, MEMORY_RECENT_LINE_MAX_CHARS) : [MEMORY_RECENT_NONE];
  }
  const { head, said } = viewerLines(source, ask.username);
  return newestThatFit(head, said, MEMORY_RESULT_MAX_LINES - head.length);
}

/** Every saved viewer whose username IS the asked one (one per platform), most recently seen first. */
function viewersNamed(source: MemorySource, username: string): MemoryViewer[] {
  // The reader's search is "name holds"; the brain's ask is one viewer. The whole match is made on every page of
  // names that hold it, so a crowd of longer names seen more recently never hides the one asked for.
  const wanted = username.toLowerCase();
  const named: MemoryViewer[] = [];
  let before: { lastSeen: number; id: number } | undefined;
  for (let page = 0; page < MEMORY_VIEWER_MATCH_PAGES; page++) {
    const rows = source.findViewers(username, { limit: PAGE_MAX, ...(before ? { before } : {}) });
    for (const row of rows) if (row.username.toLowerCase() === wanted) named.push(row);
    if (rows.length < PAGE_MAX) break;
    const last = rows.at(-1)!;
    before = { lastSeen: last.lastSeen, id: last.id };
  }
  return named;
}

/** One viewer across every session: the count and the first and last time seen, then their newest visible lines. */
function viewerLines(source: MemorySource, username: string): { head: string[]; said: string[] } {
  const named = viewersNamed(source, username);
  const viewer = named[0]; // the most recently seen
  if (!viewer) return { head: [`no viewer named ${username} is in Nakama's record`], said: [] };
  const said: MemoryEntry[] = [];
  let before: { ts: number; id: number } | undefined;
  for (let page = 0; page < VIEWER_SCAN_PAGES && said.length < MEMORY_VIEWER_LINES_MAX; page++) {
    const rows = source.viewerEntries(viewer.id, { ...(before ? { before } : {}) });
    if (rows.length === 0) break;
    for (const row of rows) if (row.kind === 'chat' && visible(row) && said.length < MEMORY_VIEWER_LINES_MAX) said.push(row);
    const last = rows.at(-1)!;
    before = { ts: last.ts, id: last.id };
  }
  const others = named.length - 1;
  return {
    head: [
      `viewer ${viewer.username} (${viewer.displayName}) on ${viewer.platform}: ${viewer.lineCount} saved lines, first seen ${day(viewer.firstSeen)} ${minute(viewer.firstSeen)}, last seen ${day(viewer.lastSeen)} ${minute(viewer.lastSeen)}`,
      ...(others > 0 ? [`(${others} more with this name on other platforms are not shown)`] : []),
    ],
    said: said.reverse().map((e) => `[${day(e.ts)} ${second(e.ts)}] ${viewer.username}: ${e.text}`),
  };
}

/**
 * The running session's spoken conversation inside the window, oldest first: the `MEMORY_EARLIER_LINES_MAX` most
 * recent lines of it. The record is read newest first (rows are saved in order and never deleted, so a row's id is
 * its place), and a row counts toward the cap only once it is a line of the conversation.
 */
function earlierLines(source: MemorySource, at: { sessionId: string | null; now: number }): string[] {
  if (!at.sessionId) return ['no stream session is running, so there is nothing earlier to read'];
  const since = at.now - MEMORY_EARLIER_WINDOW_MS;
  const talk: Array<{ ts: number; id: number; line: string }> = [];
  let top = source.newestId();
  for (let page = 0; page < MEMORY_EARLIER_SCAN_PAGES && top > 0 && talk.length < MEMORY_EARLIER_LINES_MAX; page++) {
    const from = Math.max(0, top - PAGE_MAX);
    const rows = source.since(from, PAGE_MAX);
    let inWindow = false;
    for (let i = rows.length - 1; i >= 0 && talk.length < MEMORY_EARLIER_LINES_MAX; i--) {
      const row = rows[i]!;
      if (row.id > top || row.ts < since) continue;
      inWindow = true;
      const line = row.sessionId === at.sessionId ? talkLine(row) : null;
      if (line) talk.push({ ts: row.ts, id: row.id, line });
    }
    if (rows.length > 0 && !inWindow) break; // a whole page from before the window: nothing older is wanted
    top = from;
  }
  if (talk.length === 0) return ['nothing was said between you and the streamer earlier in this stream'];
  return talk.sort((a, b) => a.ts - b.ts || a.id - b.id).map((t) => t.line);
}

/**
 * Who said a row of the spoken conversation, or null when the row is not part of it: the streamer's sentence, or the
 * companion's reply to it by voice. A reply written for chat is not one (posted, or drafted and withheld:
 * `via: 'chat'`), whether or not it was also read aloud; nor is an alert line, a thought or a studio say (`source`
 * other than `conversation`); nor a hidden or test row. The ONE rule: "earlier" and an earlier session
 * (`record/sessionHistory.ts`) both read it.
 */
export function talkSpeaker(row: MemoryEntry): 'streamer' | 'companion' | null {
  if (!visible(row)) return null;
  if (row.kind === 'reply') return row.data?.via === 'spoken' && row.data?.source === 'conversation' ? 'companion' : null;
  if (row.kind !== 'mic') return null;
  // A sentence the security layer held or dropped was never part of the conversation.
  const fate = row.data?.fate;
  return fate === 'answered' || fate === 'unanswered' ? 'streamer' : null;
}

/**
 * A sentence the mic heard and saved but never sent (wake mode: no wake word, or a cancel; fate `heard`). It is what
 * the streamer said to the room, viewers' lines read aloud included, so it is never part of the spoken conversation
 * (`talkSpeaker` is null for it) and never the streamer's own word: the passes read it as data (`secondBrain/learn.ts`).
 * A hidden or test row is not one.
 */
export function isHeardRow(row: MemoryEntry): boolean {
  return visible(row) && row.kind === 'mic' && row.data?.fate === 'heard';
}

/**
 * May a heard line reach a CLI? THE ONE shared check (wake security read W1; ruling: "one shared check, not three
 * copies"): a heard row holds viewers' lines read aloud, so it meets the SAME tripwire a chat line meets
 * (`isSystemManipulationAttempt`, imported, never copied) before any CLI reads it. It runs when a row is READ, so a row
 * saved before this check is covered too, and it adds no field. Every reader of a heard row asks it: the learning pass
 * (`secondBrain/learn.ts`), the ten-minute pass (`secondBrain/jobs.ts`), the heard-after-wake list
 * (`record/heardAfterWake.ts`) and the daemon's wake context fence.
 */
export function heardLineReachesCli(text: string): boolean {
  return !isSystemManipulationAttempt(String(text ?? ''));
}

/** A row of the spoken conversation as one line of "earlier", with its time, or null (`talkSpeaker`). */
export function talkLine(row: MemoryEntry): string | null {
  const speaker = talkSpeaker(row);
  return speaker ? `[${second(row.ts)}] ${speaker}: ${row.text}` : null;
}

/** One earlier session, read by the injected reader. Unwired, failed or not found is a plain line, never a throw. */
async function sessionLines<R extends MemorySource>(
  source: R, selector: SessionSelector, at: { sessionId: string | null; now: number }, deps: MemoryAskDeps<R>,
): Promise<string[]> {
  if (!deps.sessionHistory) { deps.note?.('session-history-unwired'); return [SESSIONS_UNAVAILABLE]; }
  let found: Awaited<ReturnType<SessionHistoryRead<R>>>;
  try {
    found = await deps.sessionHistory(source, selector, { now: new Date(at.now), ...(at.sessionId ? { currentSessionId: at.sessionId } : {}) });
  } catch {
    deps.note?.('session-history-failed');
    return [SESSIONS_UNAVAILABLE];
  }
  if (!found) return [selector.kind === 'last' ? "there is no earlier session in Nakama's record" : `no session started on ${selector.date}`];
  return newestThatFit([`session that started ${found.startedAt}`], found.lines, MEMORY_SESSION_LINES_MAX);
}
