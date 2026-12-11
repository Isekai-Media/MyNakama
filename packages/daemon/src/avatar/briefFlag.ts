/**
 * THE BRIEF FLAG: a change of companion or of any system setting raises the flag, and the brief is sent again; while
 * the flag is clear, the conversation that follows gets no brief. It tells whether the Brain's session holds the brief as it stands now. It decides nothing about a
 * turn: what a turn carries is the pool's choice of form and the held blocks' hashes (`sentBlocks.ts`). The flag only
 * names what changed and when the session was briefed again, for the Brain widget (`GET /api/brain/brief`).
 *
 * Stale is read, never pushed: each named source gives a fingerprint of one input the brief is built from (the
 * companion, the spellbook, the connections, the notes folder, the persona's brain), and the flag compares it with
 * the fingerprint the session was last briefed on. So every way a setting can change raises it, with no hook per
 * setter. A restart of the Brain's CLI is the one raise that is pushed (`restart`).
 */
import type { BrainBrief, BriefMode } from '@nakama/contracts/brain';

/** One input of the brief, by the name the widget shows, and its fingerprint now. */
type BriefSources = Readonly<Record<string, () => string>>;
/** The name a CLI restart is shown by. */
export const BRIEF_RESTART = 'CLI restart';
/** The name of the pool's bounded resend of the long rules (`RULES_RESEND_EVERY_TURNS`), the one re-brief that needs no change. */
const BRIEF_CADENCE = 'rules cadence';

interface BriefTurn {
  /** The form the pool sent: `full` (the whole brief), `brief` (the session form), `resend` (the rules again). */
  form?: 'full' | 'brief' | 'resend';
  /** False when the brain keeps no session of its own, so it is sent the whole brief with every turn. */
  held?: boolean;
}

export class BriefFlag {
  /** The fingerprints the session was last briefed on; null while no session holds a brief (Off, before the warm-up). */
  private seen: Record<string, string> | null = null;
  private restarted = false;
  private mode: Exclude<BriefMode, 'off'> = 'session';
  private last: BrainBrief['last'] = null;

  constructor(private readonly deps: { sources: BriefSources; isOn: () => boolean; now?: () => number }) {}

  private read(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, value] of Object.entries(this.deps.sources)) {
      try { out[name] = value(); } catch { out[name] = ''; }
    }
    return out;
  }

  /** What changed since the session's brief, by name; empty with no session. */
  private staleNow(): string[] {
    const seen = this.seen;
    if (!seen) return [];
    const now = this.read();
    const why = Object.keys(now).filter((name) => now[name] !== seen[name]);
    return this.restarted ? [...why, BRIEF_RESTART] : why;
  }

  /** On: a new session holds nothing; its warm-up turn is its brief. */
  begin(): void { this.seen = null; this.restarted = false; this.last = null; }

  /** The Brain's CLI came up again while On: its new session holds no brief until a turn carries one. */
  restart(): void { if (this.seen) this.restarted = true; }

  /**
   * A Brain turn was answered (the warm-up, a spoken turn, a reminder): the session holds what it carried. A turn
   * after the warm-up that found the flag raised, or that the pool sent whole or with the rules again, is a re-brief.
   */
  answered(turn: BriefTurn, opts: { warmUp?: boolean } = {}): void {
    this.mode = turn.held === false ? 'every-turn' : 'session';
    const why = this.staleNow();
    if (!opts.warmUp && this.seen && this.mode === 'session') {
      const what = why.length ? why : turn.form === 'full' ? [BRIEF_RESTART] : turn.form === 'resend' ? [BRIEF_CADENCE] : [];
      if (what.length) this.last = { what, at: (this.deps.now ?? Date.now)() };
    }
    this.seen = this.read();
    this.restarted = false;
  }

  state(): BrainBrief {
    if (!this.deps.isOn()) return { v: 1, mode: 'off', current: false, stale: [], last: null };
    if (this.mode === 'every-turn') return { v: 1, mode: 'every-turn', current: true, stale: [], last: this.last };
    const stale = this.seen ? this.staleNow() : [];
    return { v: 1, mode: 'session', current: !!this.seen && !stale.length, stale, last: this.last };
  }
}
