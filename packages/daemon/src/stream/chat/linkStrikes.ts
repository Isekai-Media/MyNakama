/**
 * LINK STRIKES: a viewer who sends a link hears that the companion does not read links,
 * and a repeat gets a firm warning. A chat line that carries a link (`carriesLink`) is never read by any CLI; code
 * counts it here, per platform user id, and code alone decides what it earns: the first is the no, the second the
 * warning, every later one is counted in silence. Across all viewers at most one refusal is spoken per window; the rest
 * are counted in silence. The words of the no and the warning are the Brain's; the facts it is handed are the constants
 * below and hold no viewer text. The count is KEPT (only how many strikes a user
 * gets): one number on the viewer's row in the record (`viewers.link_strikes`, through
 * `KeptLinkStrikes`), read the first time a viewer is struck in a run and raised by one on every strike, spoken or
 * silent. No restart and no new stream resets it, and nothing happens at any count. Docs: docs/stream/README.md.
 */
import type { ChatEvent } from './types.js';
import type { ViewerRole } from '@nakama/contracts/memory';
import { carriesLink } from './spamFlag.js';

/**
 * THE LINK REFUSAL'S SETTINGS, in one place:
 * - `spokenPerViewer`: the link counts that are answered aloud for one viewer (1 = the no, 2 = the warning); later
 *   links are counted in silence.
 * - `spokenEveryMs`: across all viewers, at most one refusal is spoken per this window; the rest are counted in silence.
 * - `moderatorsExempt`: a moderator's link earns no strike and no spoken no (it is still never read by any CLI). A
 *   moderator is one the streamer promoted in Nakama (`StoredRoles`), never one a platform badge names.
 */
export const LINK_REFUSAL_SETTINGS = {
  spokenPerViewer: 2,
  spokenEveryMs: 30_000,
  moderatorsExempt: true,
} as const;
export type LinkRefusalSettings = { spokenPerViewer: number; spokenEveryMs: number; moderatorsExempt: boolean };

/** Which answer a link earns: the first from a viewer is the no, the second the warning, every later one silence. */
export type LinkStrikeStep = 'no' | 'warning' | 'silent';
interface LinkStrike { count: number; step: LinkStrikeStep }

/** How many viewers' counts this run holds in memory; the oldest goes first past it (the kept count stays in the record). */
const LINK_STRIKES_MAX = 5_000;

/** What is kept in place of a link line's words (the chat seat, the record, the transcript, the helper's digest). */
export const LINK_REFUSED_LINE = '(sent a message with a link; Nakama does not read links, so its words were not read)';

/** The fact the Brain is handed for a spoken step. Code's words, never the viewer's; the answer's wording is the Brain's. */
export function linkRefusalFact(step: Exclude<LinkStrikeStep, 'silent'>): string {
  return step === 'no'
    ? 'This viewer sent a chat message with a link. You do not read links, so its words were not read. Tell them aloud, in your own words and one short line, that you do not read links.'
    : 'This viewer sent another chat message with a link after being told you do not read links. Its words were not read. Warn them aloud, firmly, in your own words and one short line, that if they keep sending links they may be banned.';
}

/** The count's key: the platform and its user id; with no id, the login, kept apart from every id. */
function keyOf(chat: Pick<ChatEvent, 'platform' | 'userId' | 'username'>): string {
  return JSON.stringify([chat.platform, chat.userId ? 'id' : 'login', chat.userId || chat.username.toLowerCase()]);
}

/**
 * Where the count is kept for good: the record's viewer row, keyed like it (platform, then the platform user id, else
 * the login). `count` is the kept number (0 for none); `add` raises it by one. A number only: no words of the line.
 */
export interface KeptLinkStrikes {
  count(chat: StruckChat): number;
  add(chat: StruckChat): void;
}
/**
 * A viewer's STORED role: the role the streamer set by hand on
 * the record's viewer row, keyed like it. The link rule's moderator exemption reads this and nothing else: a platform's
 * moderator badge (`ChatEvent.senderRole`) makes nobody a moderator here. Nothing in chat and no model writes it.
 */
export interface StoredRoles {
  role(chat: Pick<ChatEvent, 'platform' | 'userId' | 'username'>): ViewerRole;
}

/** True when the stored role makes this sender a moderator; a store that cannot be read makes nobody one. */
export function storedModerator(roles: StoredRoles | undefined, chat: Pick<ChatEvent, 'platform' | 'userId' | 'username'>): boolean {
  if (!roles) return false;
  try { return roles.role(chat) === 'moderator'; } catch { return false; }
}

/** What a strike reads of a chat line: who, on which platform, and whether it is a test line. Never its words. */
type StruckChat = Pick<ChatEvent, 'platform' | 'userId' | 'username' | 'displayName' | 'ts' | 'test'>;

export class LinkStrikes {
  /** This run's counts: seeded from the kept count the first time a viewer is struck, then raised here. */
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly spokenPerViewer: number = LINK_REFUSAL_SETTINGS.spokenPerViewer,
    private readonly kept?: KeptLinkStrikes,
  ) {}

  /**
   * Count one link line from this viewer and say which answer it earns. The count goes on from the kept one, so a
   * viewer struck before a restart is not given a fresh first no. A test line is counted for the run but never kept.
   * A store that cannot be read or written leaves the count to this run; it never throws into chat.
   */
  strike(chat: StruckChat): LinkStrike {
    const key = keyOf(chat);
    const keep = !chat.test && this.kept;
    const before = this.counts.get(key) ?? (keep ? this.keptCount(keep, chat) : 0);
    const count = before + 1;
    if (keep) { try { keep.add(chat); } catch { /* this run still counts it */ } }
    this.counts.delete(key);
    this.counts.set(key, count);
    if (this.counts.size > LINK_STRIKES_MAX) this.counts.delete(this.counts.keys().next().value!);
    const step: LinkStrikeStep = count > this.spokenPerViewer ? 'silent' : count === 1 ? 'no' : 'warning';
    return { count, step };
  }

  private keptCount(kept: KeptLinkStrikes, chat: StruckChat): number {
    try {
      const n = kept.count(chat);
      return Number.isInteger(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }
}

/** Across all viewers: one spoken refusal per window. `take` says whether this one may speak, and starts the window if so. */
export class LinkRefusalWindow {
  private last = Number.NEGATIVE_INFINITY;

  constructor(private readonly everyMs: number = LINK_REFUSAL_SETTINGS.spokenEveryMs, private readonly now: () => number = Date.now) {}

  take(): boolean {
    const t = this.now();
    if (t - this.last < this.everyMs) return false;
    this.last = t;
    return true;
  }
}

/** One refused line as the chat helper's digest reads it: when, who (cleaned by the caller), and the refusal line. */
export interface RefusedRow { at: number; user: string }
/** The refused rows kept for the digest, newest last. */
export const REFUSED_ROWS_MAX = 50;

/**
 * A chat line as anything a CLI may later read keeps it (the record, the session transcript): a line that carries a
 * link keeps its who, platform id and when, and `LINK_REFUSED_LINE` in place of its words. Any other line is returned
 * as it is.
 */
export function withoutLinkWords<T extends { message: string }>(chat: T): T {
  return carriesLink(chat.message) ? { ...chat, message: LINK_REFUSED_LINE } : chat;
}
