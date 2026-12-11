/**
 * THE CHAT REPORTS (chat never drops): what the chat seat tells the brain.
 * - A chat line is no report of its own: the brain reads the room's recent lines in its turn's recent block
 *   (`avatar/turnContext.ts`), a refused link there as `LINK_REFUSED_LINE` and never its words.
 * - Every `CHAT_REPORT_EVERY_MS`, one keyed `cycle` report says how many lines came and from whom. It is carried
 *   until a turn takes it, so the count covers every line since the last one the brain saw, even when the seat's cap
 *   let older lines fall off.
 * - Every unmentioned question of that cycle is one keyed `question` report: data for the Brain, never a Chat CLI turn
 *   (the Chat CLI answers mentions only, since 2026-12-07). A mention is not one: it has the mention road.
 * Viewers' words are cleaned by the caller's `clean` before they are posted; the bus quotes and fences them.
 */
import { createHash } from 'node:crypto';
import type { Seat } from '../../brain/bus.js';
import { cutWhole } from './promptGuard.js';
import type { ChatEvent } from './types.js';
import { carriesLink } from './spamFlag.js';

/** How often the chat seat sends the brain its cycle report (and its question reports). */
export const CHAT_REPORT_EVERY_MS = 30_000;
/** How many chatters a cycle report names; the rest are a count. */
const CHAT_REPORT_NAMES_MAX = 8;
/** The characters a chatter's name keeps in a cycle report. */
const NAME_MAX_CHARS = 24;
/** The key of the cycle report on the bus: one at a time, the newer replacing the older in its place. */
export const CYCLE_KEY = 'cycle';
/**
 * The key of a question report: `question ` and 32 hex characters of the sha-256 of the message id, so it is one fixed
 * length under the bus's key limit whatever the id, and the same key for the post and the lookup.
 */
export const questionKey = (chat: ChatEvent): string => `question ${createHash('sha256').update(String(chat.id)).digest('hex').slice(0, 32)}`;

/** The words a question opens with, when it has no question mark. */
const QUESTION_OPENERS = new Set([
  'who', 'what', 'when', 'where', 'why', 'how', 'which', 'whose', 'whom',
  'is', 'are', 'am', 'was', 'were', 'do', 'does', 'did', 'can', 'could', 'would', 'will', 'should', 'shall',
  'have', 'has', 'may', 'anyone', 'anybody', 'wanna',
]);
/**
 * THE QUESTION TEST: a line asks something when it holds a `?`, or when its first word is one a question opens
 * with (`QUESTION_OPENERS`). A heuristic: the brain decides what, if anything, to answer.
 */
export function isQuestion(text: string): boolean {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) return false;
  if (t.includes('?')) return true;
  const first = t.toLowerCase().match(/^[a-z']+/)?.[0] ?? '';
  return QUESTION_OPENERS.has(first);
}

export interface ReportedQuestion { chat: ChatEvent; key: string }

interface ChatReportsDeps {
  seat: Pick<Seat, 'post' | 'waiting' | 'taken'>;
  /** Clean a viewer's name or words for the brain (the active persona's markers made inert). */
  clean: (text: string) => string;
  /** Did this line take the mention road (it names the persona)? Then it is no question report. */
  mentioned: (chat: ChatEvent) => boolean;
  /** The cycle's question read: the questions of a cycle, once their reports are on the bus, oldest first. The daemon
   *  wires no voice road to it (the Chat CLI answers mentions only, 2026-12-07); a question reaches the Brain as data. */
  onQuestions?: (questions: ReportedQuestion[]) => void;
}

export class ChatReports {
  /** Lines per chatter since the last cycle report a turn took. */
  private counts = new Map<string, number>();
  /** Lines per chatter since the last cycle. */
  private fresh = new Map<string, number>();
  private questions: ChatEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: ChatReportsDeps) {}

  /** One chat line that reached the chat seat: counted, and kept for the cycle if it asks something. */
  push(chat: ChatEvent): void {
    const name = chat.displayName || chat.username;
    // A line that carries a link is never read, so it is no question.
    const link = carriesLink(chat.message);
    this.fresh.set(name, (this.fresh.get(name) ?? 0) + 1);
    if (!link && isQuestion(chat.message) && !this.deps.mentioned(chat)) this.questions.push(chat);
  }

  /** One cycle: the cycle report (when a line came) and one report per unmentioned question, then the hand-on. */
  flush(): void {
    // Seen means delivered: the count starts over only once an answered turn took the last cycle report.
    // One that waits, or that the cap or the age limit took off the bus, was never seen: its lines are counted on, and
    // a lost one is posted again even when no new line came.
    const carried = this.counts.size > 0 && !this.deps.seat.taken(CYCLE_KEY);
    const lost = carried && !this.deps.seat.waiting(CYCLE_KEY);
    if (this.fresh.size || lost) {
      if (!carried) this.counts.clear();
      for (const [name, n] of this.fresh) this.counts.set(name, (this.counts.get(name) ?? 0) + n);
      this.fresh.clear();
      this.deps.seat.post({ kind: 'cycle', key: CYCLE_KEY, text: this.cycleText() });
    }
    const asked = this.questions.splice(0).map((chat) => {
      const key = questionKey(chat);
      this.deps.seat.post({ kind: 'question', key, at: chat.ts, text: `${this.deps.clean(chat.displayName || chat.username)} asked: ${this.deps.clean(chat.message)}` });
      return { chat, key };
    });
    if (asked.length) this.deps.onQuestions?.(asked);
  }

  start(everyMs: number = CHAT_REPORT_EVERY_MS): void {
    this.stop();
    this.timer = setInterval(() => this.flush(), everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private cycleText(): string {
    const rows = [...this.counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const total = rows.reduce((sum, [, n]) => sum + n, 0);
    const named = rows.slice(0, CHAT_REPORT_NAMES_MAX).map(([name, n]) => `${cutWhole(this.deps.clean(name), NAME_MAX_CHARS)} (${n})`);
    const more = rows.length - named.length;
    return `${total} chat lines since the last chat report you saw, from ${named.join(', ')}${more > 0 ? `, and ${more} more chatters` : ''}`;
  }
}
