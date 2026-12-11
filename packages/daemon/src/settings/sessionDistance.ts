/**
 * The distance the body is at (the distance axis, 2026-11-20): what a page's distance row lights. ONE live holder,
 * fed by `CompanionBody`'s `onDistance` (a real change of the level the stage reports) and told when the body
 * connects, so the row can say "no body" apart from "between stops".
 *
 * Live only, never saved: like the brain's energy it is a fact of this session, and a fresh start begins at Default
 * (the engine's own first stop). Nothing here sends to a renderer: `onChange` feeds `companion.live` only. A move to a
 * level goes through the avatar command door, never through here.
 */
import { DISTANCE_LEVELS, type DistanceLevel } from '@nakama/contracts/skillBook';
import type { CompanionDistance } from '@nakama/contracts/settings';

interface SessionDistanceDeps {
  /** Whether a body is connected now (`CompanionBody.connected`). */
  connected: () => boolean;
}

export class SessionDistance {
  private level: DistanceLevel | null = null;
  /** What the listeners were last told. It starts as the no-body value and the first check corrects it. The
   *  constructor never reads a dep: at boot `connected` can close over a body not yet built (the 132ed29 TDZ crash). */
  private told: CompanionDistance = { level: null, connected: false };
  private readonly listeners = new Set<(distance: CompanionDistance) => void>();

  constructor(private readonly deps: SessionDistanceDeps) {}

  /** The body's one distance report: a level, or null between stops / with no body. A name that is not a level reads as null. */
  follow(level: unknown): void {
    this.level = (DISTANCE_LEVELS as readonly unknown[]).includes(level) ? level as DistanceLevel : null;
    this.check();
  }

  /** The body connected or left: re-read the connection, and tell the listeners if what a page shows changed. */
  bodyChanged(): void {
    this.check();
  }

  /** What a page's distance row shows. With no body, no level is lit. */
  current(): CompanionDistance {
    const connected = this.deps.connected();
    return { level: connected ? this.level : null, connected };
  }

  /** Told on a real change only. Returns the unsubscribe. */
  onChange(listener: (distance: CompanionDistance) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private check(): void {
    const now = this.current();
    if (now.level === this.told.level && now.connected === this.told.connected) return;
    this.told = now;
    for (const listener of this.listeners) listener(now);
  }
}
