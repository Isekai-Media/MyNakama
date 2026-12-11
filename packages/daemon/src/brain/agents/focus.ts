/**
 * "Notice two hours at the desk and stretch until the user does": rule-based, no model. The only
 * input is the OS idle time (milliseconds since the last key or mouse input), sampled by the desktop
 * shell about once a minute; nothing is recorded but this count. Focus adds up while the user is
 * active; a break resets it. At the threshold the choreographer's store gets a `stretch` script,
 * repeated gently until the user steps away. Quiet hours and the setting suppress it.
 */
import type { NakamaProfile } from '../../settings/profile.js';
import { SCRIPT_VERSION, type BehaviourScript, type ScriptStore } from './choreography.js';

const MINUTE_MS = 60_000;
/** About two hours of focus brings a stretch. */
export const FOCUS_THRESHOLD_MS = 120 * MINUTE_MS;
/** Idle this long (a few minutes away from the desk) is a break: the count starts over. */
export const BREAK_RESET_MS = 5 * MINUTE_MS;
/** While still focused past the threshold, the stretch comes back this often, never every minute. */
export const NUDGE_REPEAT_MS = 10 * MINUTE_MS;
/** Samples further apart than this (the app was closed, the PC slept) add no focus. */
const MAX_SAMPLE_GAP_MS = 15 * MINUTE_MS;
const STRETCH_HOLD_SECONDS = 10;

export class FocusTracker {
  private focused = 0;
  private last: number | null = null;

  get focusedMs(): number {
    return this.focused;
  }

  sample(at: number, idleMs: number): void {
    if (idleMs >= BREAK_RESET_MS) {
      this.focused = 0;
    } else if (this.last !== null && at > this.last && at - this.last <= MAX_SAMPLE_GAP_MS) {
      this.focused += at - this.last;
    }
    this.last = at;
  }
}

/** The setting ("Remind me to stretch"): unset, it is on at a desk and off on a stream. */
export function stretchReminderOn(setting: boolean | null | undefined, profile: NakamaProfile | null | undefined): boolean {
  return setting ?? profile !== 'streamer';
}

const pad = (n: number) => String(n).padStart(2, '0');

export function stretchScript(at: Date): BehaviourScript {
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
  return {
    version: SCRIPT_VERSION,
    id: `stretch-${stamp}`,
    createdAt: at.toISOString(),
    source: 'rules',
    steps: [
      { atSeconds: 0, mood: 'bright', intent: 'stretch', holdSeconds: STRETCH_HOLD_SECONDS },
      { atSeconds: STRETCH_HOLD_SECONDS, mood: 'calm', intent: 'look_around', holdSeconds: STRETCH_HOLD_SECONDS },
    ],
  };
}

interface StretchNudgerDeps {
  scripts: Pick<ScriptStore, 'save'>;
  /** Settings → Companion → Remind me to stretch (through `stretchReminderOn`). */
  enabled: () => boolean;
  /** Quiet hours right now. */
  quiet: () => boolean;
}

export class StretchNudger {
  private readonly tracker = new FocusTracker();
  private lastNudge: number | null = null;

  constructor(private readonly deps: StretchNudgerDeps) {}

  /** One idle-time sample; true when a stretch script was queued. */
  async sample(at: number, idleMs: number): Promise<boolean> {
    this.tracker.sample(at, idleMs);
    if (idleMs >= BREAK_RESET_MS) this.lastNudge = null;
    if (this.tracker.focusedMs < FOCUS_THRESHOLD_MS) return false;
    if (!this.deps.enabled() || this.deps.quiet()) return false;
    if (this.lastNudge !== null && at - this.lastNudge < NUDGE_REPEAT_MS) return false;
    await this.deps.scripts.save(stretchScript(new Date(at)));
    this.lastNudge = at;
    return true;
  }
}
