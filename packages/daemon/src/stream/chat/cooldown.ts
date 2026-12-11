import type { PersonaCooldowns } from '../../personas/types.js';

/** The hourly cap's rolling window. */
const HOUR_MS = 3_600_000;

type CooldownReason = 'cooldown_persona' | 'cooldown_chatter' | 'cooldown_hourly';

export interface CooldownDecision {
  ok: boolean;
  reason?: CooldownReason;
  /** Milliseconds until this gate would clear. For the hourly cap: until its oldest send leaves the window. */
  retryInMs?: number;
}

/**
 * Per-persona send rate limiter. `check()` is read-only — call it before
 * deciding to engage. `record()` commits a send timestamp; call it only
 * when a reply is actually posted, so skips never burn the cooldown.
 *
 * Three independent gates (all from persona.cooldowns):
 *   - perPersonaSeconds: minimum gap between this persona's sends, any chatter.
 *   - perChatterSeconds: minimum gap between sends to the SAME chatter.
 *   - globalCapPerHour: max sends in any rolling 60-minute window.
 *
 * In-memory only — a daemon restart resets cooldowns, which is the right
 * behaviour (fresh session, no stale lockouts).
 */
export class CooldownTracker {
  // -Infinity = "never sent" → `now - (-Infinity)` is Infinity, so a fresh
  // persona / first-seen chatter is never on cooldown regardless of clock value.
  private lastSendAt = Number.NEGATIVE_INFINITY;
  private lastByChatter = new Map<string, number>();
  private hourlyWindow: number[] = [];

  check(
    chatterUsername: string,
    cd: PersonaCooldowns,
    now = Date.now(),
  ): CooldownDecision {
    const personaGapMs = cd.perPersonaSeconds * 1000;
    if (personaGapMs > 0 && now - this.lastSendAt < personaGapMs) {
      return {
        ok: false,
        reason: 'cooldown_persona',
        retryInMs: personaGapMs - (now - this.lastSendAt),
      };
    }

    const chatterGapMs = cd.perChatterSeconds * 1000;
    if (chatterGapMs > 0) {
      const last = this.lastByChatter.get(chatterUsername) ?? Number.NEGATIVE_INFINITY;
      if (now - last < chatterGapMs) {
        return {
          ok: false,
          reason: 'cooldown_chatter',
          retryInMs: chatterGapMs - (now - last),
        };
      }
    }

    if (cd.globalCapPerHour > 0) {
      this.prune(now);
      if (this.hourlyWindow.length >= cd.globalCapPerHour) {
        // The window is append-ordered: its first entry is the next to leave it.
        return { ok: false, reason: 'cooldown_hourly', retryInMs: this.hourlyWindow[0]! + HOUR_MS - now };
      }
    }

    return { ok: true };
  }

  record(chatterUsername: string, now = Date.now()): void {
    this.lastSendAt = now;
    this.lastByChatter.set(chatterUsername, now);
    this.hourlyWindow.push(now);
    this.prune(now);
  }

  private prune(now: number): void {
    const cutoff = now - HOUR_MS;
    // hourlyWindow is append-ordered; drop everything older than the cutoff.
    let drop = 0;
    while (drop < this.hourlyWindow.length && this.hourlyWindow[drop]! < cutoff) drop++;
    if (drop > 0) this.hourlyWindow.splice(0, drop);
  }
}
