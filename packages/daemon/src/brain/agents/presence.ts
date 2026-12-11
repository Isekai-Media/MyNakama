/**
 * Presence for the engine's director: is someone at the keys or mouse, and what kind of app is in
 * front. From the shell's idle samples (about once a minute) and a coarse foreground kind the shell
 * classifies itself (never a window title or a path). Nothing is recorded: only the last thing said
 * is held, to know when something changed.
 */
import type { CmdPresence } from '../../avatar/types.js';
import { FOREGROUND_KINDS, type ForegroundKind } from '@nakama/contracts/agents';
export { FOREGROUND_KINDS, type ForegroundKind } from '@nakama/contracts/agents';

export const isForegroundKind = (v: unknown): v is ForegroundKind => (FOREGROUND_KINDS as readonly unknown[]).includes(v);

/** Input within this long counts as active (a sample comes about once a minute). */
const PRESENCE_ACTIVE_IDLE_MS = 90_000;
/** Never two presence commands closer than this. */
export const PRESENCE_MIN_GAP_MS = 20_000;
/** A renderer that connects later (an OBS source restarted) hears the last presence while it is this fresh. */
export const PRESENCE_FRESH_MS = 2 * 60_000;
/** The foreground kind is known while samples keep coming (one about every minute); after this, unknown. */
export const PRESENCE_STALE_MS = 3 * 60_000;

export class PresenceSignal {
  private saidActive: boolean | null = null;
  private saidKind: ForegroundKind | null = null;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private lastSent: CmdPresence | null = null;
  private seenKind: ForegroundKind | null = null;
  private seenAt = Number.NEGATIVE_INFINITY;

  /**
   * One sample; the command to send, or null. Said on a change (active or the kind) and, while
   * active, on every sample: the director hears input as moments, so an active user is a steady
   * beat. A change held back by the gap is said at the next sample.
   */
  sample(at: number, idleMs: number, foreground: ForegroundKind | undefined): CmdPresence | null {
    if (foreground) {
      this.seenKind = foreground;
      this.seenAt = at;
    }
    const active = idleMs < PRESENCE_ACTIVE_IDLE_MS;
    const kind = foreground ?? this.saidKind;
    const changed = active !== this.saidActive || kind !== this.saidKind;
    if (!changed && !active) return null;
    if (at - this.lastSentAt < PRESENCE_MIN_GAP_MS) return null;
    this.lastSentAt = at;
    this.saidActive = active;
    this.saidKind = kind;
    this.lastSent = { v: 1, cmd: 'presence', active, ...(kind ? { foreground: { kind } } : {}) };
    return this.lastSent;
  }

  /** The kind of app the shell last saw in front, while its samples are fresh; null when unknown. */
  foregroundKind(now: number): ForegroundKind | null {
    return now - this.seenAt < PRESENCE_STALE_MS ? this.seenKind : null;
  }

  /** The greeting for a newly connected renderer: the last presence while fresh, else null (an old one
   *  would say someone is here who may have left). */
  greeting(now: number): CmdPresence | null {
    return this.lastSent && now - this.lastSentAt < PRESENCE_FRESH_MS ? this.lastSent : null;
  }
}
