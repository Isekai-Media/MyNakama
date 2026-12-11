/**
 * An earlier session, read back for the conversation brain (the deep-history contract): the last session before
 * the running one, or the session(s) that started on one local date. Read only, through the paged reader with
 * bound values; no model reads anything for it.
 *
 * - The lines are the spoken conversation only: the streamer's sentences and the companion's replies by voice,
 *   oldest first. Which rows those are is the rule "earlier" uses (`memory/brainQuery.ts` `talkSpeaker`).
 * - What comes back is saved text. It is data: the caller fences it before a prompt.
 * - The work of one ask is bounded by `SESSION_HISTORY_SCAN_PAGES` reads, whatever the session holds.
 */
import { cutWhole } from '../../stream/chat/promptGuard.js';
import { talkSpeaker, type SessionSelector } from '../brainQuery.js';
import { PAGE_MAX, type MemoryEntry, type MemoryReader, type MemorySession } from './reader.js';

/** Lines handed back: the most recent ones of the session. */
export const SESSION_HISTORY_LINES_MAX = 40;
/** One line, its speaker included. */
export const SESSION_HISTORY_LINE_MAX_CHARS = 240;
/** Pages of lines (200 rows each) read for one ask. */
export const SESSION_HISTORY_SCAN_PAGES = 50;
/** Sessions of one date read for a date ask: the newest that started that day. */
const SESSION_HISTORY_DATE_SESSIONS_MAX = 10;
/** The first stretch read back from a session's end; each stretch before it is twice as long. */
const FIRST_WINDOW_MS = 5 * 60 * 1000;

/** The part of the record's reader this read uses: two paged reads. `MemoryReader` is one. */
export type RecordReader = Pick<MemoryReader, 'sessions' | 'sessionEntries'>;

interface SessionHistory { sessionId: string; startedAt: string; lines: string[] }

/**
 * One earlier session's talk, or null when there is no such session (a date that is not a real date included).
 * A date with several sessions gives them as one: `sessionId` and `startedAt` are the first of that day's.
 * `startedAt` is local time, `YYYY-MM-DD HH:MM`.
 */
export async function sessionHistory(
  reader: RecordReader,
  selector: SessionSelector,
  opts: { now: Date; currentSessionId?: string },
): Promise<SessionHistory | null> {
  const sessions = selector.kind === 'last' ? lastSession(reader, opts.currentSessionId) : sessionsOn(reader, selector.date);
  const first = sessions.at(-1); // newest first, so the last is the earliest
  if (!first) return null;
  const budget = { pages: SESSION_HISTORY_SCAN_PAGES };
  let lines: string[] = [];
  for (const session of sessions) {
    if (lines.length >= SESSION_HISTORY_LINES_MAX) break;
    lines = [...recentTalk(reader, session, SESSION_HISTORY_LINES_MAX - lines.length, opts.now.getTime(), budget), ...lines];
  }
  return { sessionId: first.id, startedAt: localMinute(first.startedAt), lines };
}

/** The newest session that is not the running one, as a list of at most one. */
function lastSession(reader: RecordReader, currentSessionId: string | undefined): MemorySession[] {
  const found = reader.sessions({ limit: 2 }).find((s) => s.id !== currentSessionId);
  return found ? [found] : [];
}

/** The sessions that started on one local date, newest first; none when the date is not a real one. */
function sessionsOn(reader: RecordReader, date: string): MemorySession[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return [];
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const start = new Date(y, mo - 1, d);
  if (start.getFullYear() !== y || start.getMonth() !== mo - 1 || start.getDate() !== d) return []; // Feb 30 rolls over
  const dayStart = start.getTime();
  const dayEnd = new Date(y, mo - 1, d + 1).getTime();
  return reader.sessions({ before: dayEnd, limit: SESSION_HISTORY_DATE_SESSIONS_MAX }).filter((s) => s.startedAt >= dayStart);
}

/**
 * The newest `want` talk lines of one session, oldest first. The reader pages forward only, so the session is
 * read in stretches from its end backwards, each twice as long as the one after it; a stretch the budget cannot
 * finish is left out whole, so what is given is always the newest talk with no gap in it.
 */
function recentTalk(reader: RecordReader, session: MemorySession, want: number, now: number, budget: { pages: number }): string[] {
  const kept: string[] = [];
  let upper = Number.POSITIVE_INFINITY;
  let span = FIRST_WINDOW_MS;
  let lower = (session.endedAt ?? now) - span;
  while (kept.length < want) {
    const whole = lower <= session.startedAt; // the last stretch reaches back to the session's first row
    const from = whole ? 0 : lower;
    const talk = stretchTalk(reader, session.id, from, upper, budget);
    if (!talk) break;
    kept.unshift(...talk);
    if (whole) break;
    upper = from;
    span *= 2;
    lower = from - span;
  }
  return kept.slice(-want);
}

/** The talk lines of one session with `from <= ts < upper`, oldest first; null when the budget ran out first. */
function stretchTalk(reader: RecordReader, sessionId: string, from: number, upper: number, budget: { pages: number }): string[] | null {
  const talk: string[] = [];
  let after = { ts: from - 1, id: Number.MAX_SAFE_INTEGER };
  for (;;) {
    if (budget.pages <= 0) return null;
    budget.pages--;
    const rows = reader.sessionEntries(sessionId, { after, limit: PAGE_MAX });
    for (const row of rows) {
      if (row.ts >= upper) return talk;
      const line = talkLine(row);
      if (line) talk.push(line);
    }
    const last = rows.at(-1);
    if (!last || rows.length < PAGE_MAX) return talk;
    after = { ts: last.ts, id: last.id };
  }
}

/**
 * A row of the spoken conversation as one line, or null (`talkSpeaker`, the one eligibility rule). Whitespace runs
 * become one space (a replacement, never a removal that joins words), then the whole line is cut.
 */
function talkLine(row: MemoryEntry): string | null {
  const speaker = talkSpeaker(row);
  return speaker ? cutWhole(`${speaker}: ${row.text.replace(/\s+/g, ' ').trim()}`, SESSION_HISTORY_LINE_MAX_CHARS) : null;
}

const two = (n: number): string => String(n).padStart(2, '0');
function localMinute(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
