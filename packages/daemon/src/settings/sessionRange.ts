/**
 * The session's range (when the companion changes its energy or range, the UI reflects it): ONE value with ONE setter, the way `SessionEnergy` holds the energy.
 * The brain's `range` row sets it (through the `settings` seat); a Settings save of the range takes the word back to
 * the saved value (`set(null)`). It lives as long as the daemon and never rewrites the saved setting.
 *
 * The range IN FORCE is the session's, else the saved one, clamped to what this companion can reach
 * (`clampRange`, the one range rule in `@nakama/contracts/companionReach`): a walker's is always `ground`. Every
 * `companionPrefs` a renderer is sent reads it through `over`, and every page is told it on `companion.live`.
 */
import { ALL_RANGES, clampRange, rangesFor, RANGE_WORDS } from '@nakama/contracts/companionReach';
import { resolveRange, type CompanionPreferences } from './companionPrefs.js';
import type { CompanionRange } from '../avatar/types.js';

interface SessionRangeDeps {
  /** The saved range (null = the default, everywhere). */
  saved: () => CompanionRange | null;
  /** Whether the companion in use flies (the one flight rule); null = not read yet. */
  flies: () => boolean | null;
}

/** What the brain's `range` call is answered: one plain line, Nakama's words. */
type RangeAnswer = { ok: true; range: CompanionRange; text: string } | { ok: false; text: string };

export class SessionRange {
  private value: CompanionRange | null = null;
  private told: CompanionRange | null = null;
  private readonly listeners = new Set<(range: CompanionRange) => void>();

  constructor(private readonly deps: SessionRangeDeps) {}

  /** The range in force now: the session's, else the saved one, clamped to what the companion can reach. */
  current(): CompanionRange {
    return clampRange(this.value ?? resolveRange(this.deps.saved()), this.deps.flies());
  }

  /**
   * The one setter for a Settings save (null: the word goes back to the saved value) and for code. A name that is not
   * a range is refused and nothing changes.
   */
  set(range: unknown): boolean {
    if (range !== null && !(ALL_RANGES as readonly unknown[]).includes(range)) return false;
    this.value = range as CompanionRange | null;
    this.check();
    return true;
  }

  /**
   * The brain's request (`SKILL range WORD`): one word, a range this companion has. A range it cannot reach (air on a
   * walker) is REFUSED, never clamped into a yes, and nothing changes.
   */
  ask(words: string): RangeAnswer {
    const word = words.trim().toLowerCase().split(/\s+/)[0] ?? '';
    const ranges = rangesFor(this.deps.flies());
    const offer = ranges.join(', ');
    if (!(ALL_RANGES as readonly string[]).includes(word)) return { ok: false, text: `range: it takes one of ${offer}` };
    const range = word as CompanionRange;
    if (!ranges.includes(range)) return { ok: false, text: `range: refused, this companion cannot fly; its range is ${RANGE_WORDS[ranges[0]!]}` };
    this.set(range);
    return { ok: true, range, text: `range: now ${RANGE_WORDS[range]}` };
  }

  /** Something the range in force reads changed (a save, the companion in use): tell the listeners if it moved. */
  check(): void {
    const now = this.current();
    if (now === this.told) return;
    this.told = now;
    for (const listener of this.listeners) listener(now);
  }

  /** Told on a real change of the range in force only. Returns the unsubscribe. */
  onChange(listener: (range: CompanionRange) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** The prefs with the range in force laid over them: what a renderer is sent. */
  over(prefs: CompanionPreferences): CompanionPreferences {
    return { ...prefs, range: this.current() };
  }
}
