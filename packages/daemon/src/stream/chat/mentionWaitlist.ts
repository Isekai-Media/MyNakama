/**
 * The mentions waiting for one persona's conversation brain. A viewer's mention that arrives while the brain is
 * busy, or inside a cooldown, waits here and goes up when the gate clears; it is never dropped for that.
 *
 * The line is bounded, so a flood of mentions cannot grow it: one waiting line per chatter (a newer one takes the
 * older one's place in the line), and `MENTION_WAITLIST_MAX` chatters at most. What leaves the line any other way
 * than going up is handed back to the caller, which records why.
 */

/** How many chatters' mentions may wait for one persona at once. */
export const MENTION_WAITLIST_MAX = 20;
/** How long a mention (or an unmentioned question) may wait for the brain. Past it, it is a skip: a late answer is worse than none. */
export const MENTION_WAIT_MAX_MS = 5 * 60_000;

type WaitlistAdd<T> =
  /** The line waits at the end. */
  | { outcome: 'waiting' }
  /** The chatter already had a line waiting: the new one took its place, and `older` left the line. */
  | { outcome: 'replaced'; older: T }
  /** The line is full and this chatter has nothing in it: the new line was not taken. */
  | { outcome: 'full' };

export class MentionWaitlist<T> {
  private lines: Array<{ chatter: string; line: T }> = [];

  constructor(private readonly max = MENTION_WAITLIST_MAX) {}

  get size(): number {
    return this.lines.length;
  }

  /** Every waiting line, earliest first. */
  all(): T[] {
    return this.lines.map((entry) => entry.line);
  }

  add(chatter: string, line: T): WaitlistAdd<T> {
    const held = this.lines.find((entry) => entry.chatter === chatter);
    if (held) {
      const older = held.line;
      held.line = line;
      return { outcome: 'replaced', older };
    }
    if (this.lines.length >= this.max) return { outcome: 'full' };
    this.lines.push({ chatter, line });
    return { outcome: 'waiting' };
  }

  /** Take the earliest line `ready` accepts out of the line, or nothing when none is ready. */
  take(ready: (line: T) => boolean): T | undefined {
    const at = this.lines.findIndex((entry) => ready(entry.line));
    if (at < 0) return undefined;
    return this.lines.splice(at, 1)[0]!.line;
  }

  /** Take every line `gone` accepts out of the line, earliest first. */
  takeAll(gone: (line: T) => boolean): T[] {
    const taken = this.lines.filter((entry) => gone(entry.line)).map((entry) => entry.line);
    if (taken.length > 0) this.lines = this.lines.filter((entry) => !gone(entry.line));
    return taken;
  }
}
