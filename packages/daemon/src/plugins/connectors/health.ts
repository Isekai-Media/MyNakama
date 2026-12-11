/**
 * THE CONNECTOR HEALTH FLAGS (contract
 * `@nakama/contracts/connectorHealth`). One flag per connector, read LIVE from the connection the daemon already holds
 * (wired in `index.ts`: OBS from `ObsScenes`' one reader, Streamer.bot from `SbClient`); no second socket or poller.
 *
 * - `whenUp` wraps a connector seat's calls once: while its flag is not green, a call answers only "<name> is not
 *   connected" and the handler never runs.
 * - `locks()` is what the live skill table needs (the seat ids locked now, each with its reason): one call.
 * - `check()` publishes `connector.health` once per change; `watchConnectorHealth` calls it on the two events that
 *   already say a connection changed (`obs.scene`, `sb.connection`), so the book and the Spellbook tab follow live.
 */
import {
  CONNECTORS, CONNECTOR_HEALTH_EVENT, notConnected, seatConnector, seatLocks, type ConnectorHealth, type ConnectorId,
} from '@nakama/contracts/connectorHealth';
import type { ConnectorHealthEvent } from '@nakama/contracts/events';
import type { SeatHandler } from '../../brain/bus.js';
import type { EventBus } from '../../core/eventBus.js';

/** Each connector's reader: true while its one held connection is up. */
type ConnectorReaders = Record<ConnectorId, () => boolean>;

export class ConnectorHealthFlags {
  private last = '';
  constructor(private readonly readers: ConnectorReaders, private readonly publish: (event: ConnectorHealthEvent) => void) {}

  /** The flags now; a reader that throws reads as not connected. */
  health(): ConnectorHealth {
    const read = (id: ConnectorId): boolean => { try { return this.readers[id]() === true; } catch { return false; } };
    return Object.fromEntries(CONNECTORS.map((c) => [c.id, read(c.id)])) as ConnectorHealth;
  }
  /** The seats locked now, each with its one answer. */
  locks(): Record<string, string> { return seatLocks(this.health()); }
  /** A seat's lock now: its one answer, or null when the seat needs no connector or its connector is up. */
  lockOf(seat: string): string | null {
    const id = seatConnector(seat);
    return id && !this.health()[id] ? notConnected(id) : null;
  }
  /** Re-read the flags; publish once when any changed (the first check always publishes). */
  check(): void {
    const health = this.health(), key = JSON.stringify(health);
    if (key === this.last) return;
    this.last = key;
    this.publish({ type: CONNECTOR_HEALTH_EVENT, health });
  }
}

/** Re-read the flags on each event that says a connection changed; checks once now. Returns the unsubscribe. */
export function watchConnectorHealth(bus: EventBus, flags: ConnectorHealthFlags): () => void {
  const off = bus.subscribe((event) => { if (event.type === 'obs.scene' || event.type === 'sb.connection') flags.check(); });
  flags.check();
  return off;
}

/** A seat's calls, each wrapped once: locked, it answers only the lock's reason. A seat with no connector is unchanged. */
export function whenUp<C extends Readonly<Record<string, SeatHandler>>>(flags: Pick<ConnectorHealthFlags, 'lockOf'>, seat: string, calls: C): C {
  if (!seatConnector(seat)) return calls;
  return Object.fromEntries(Object.entries(calls).map(([name, handler]) => [name, ((call) => {
    const why = flags.lockOf(seat);
    return why ? [why] : handler(call);
  }) satisfies SeatHandler])) as unknown as C;
}
