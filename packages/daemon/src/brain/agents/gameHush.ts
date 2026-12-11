/**
 * "Quiet while I game" (Settings → Companion; on unless switched off). While the shell reports a game
 * in front (presence's coarse foreground kind, never a title), the companion says nothing unprompted:
 * no idle thoughts, no greeting or good-night bubble. It stays visibly alive (its life, scripts and
 * presence are untouched) and still answers chat, alerts and being spoken to, which never pass
 * through here. When the shell stops reporting, the kind is unknown and nothing is hushed.
 */
import type { PresenceSignal } from './presence.js';

/** Settings → Companion → Quiet while I game: unset, on. */
export function quietWhileGamingOn(setting: boolean | null | undefined): boolean {
  return setting ?? true;
}

interface GameHushDeps {
  presence: Pick<PresenceSignal, 'foregroundKind'>;
  enabled: () => boolean;
  now?: () => number;
}

export class GameHush {
  constructor(private readonly deps: GameHushDeps) {}

  hushed(): boolean {
    return this.deps.enabled() && this.deps.presence.foregroundKind(this.deps.now?.() ?? Date.now()) === 'game';
  }

  /** An unprompted line (a greeting, a good night) that goes nowhere while hushed. */
  gate<A extends unknown[]>(say: (...args: A) => void): (...args: A) => void {
    return (...args) => {
      if (!this.hushed()) say(...args);
    };
  }
}
