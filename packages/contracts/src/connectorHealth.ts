/**
 * THE CONNECTOR HEALTH FLAGS: ONE flag per connector the
 * Spellbook has a chapter for, read from the connection the daemon already holds (OBS: the one scene reader;
 * Streamer.bot: its client). A seat whose connector is not up is locked: its rows are shown locked, and a call on it
 * answers only `notConnected(id)`, the connector's name and nothing else (no troubleshooting text).
 *
 * The `connector.health` event (`./events.ts`) carries the flags on every change.
 */
import { CHAT_SEAT, MODERATION_SEAT, OBS_SEAT } from './skillBook.js';

/** The connectors, by id, with the name a locked call says. */
export const CONNECTORS = [
  { id: 'obs', name: 'OBS' },
  { id: 'streamerbot', name: 'Streamer.bot' },
] as const;
export type ConnectorId = (typeof CONNECTORS)[number]['id'];

/** Each connector's one flag: true is green (connected). */
export type ConnectorHealth = Record<ConnectorId, boolean>;

/** The event's type, on the bus and on `/ws`. */
export const CONNECTOR_HEALTH_EVENT = 'connector.health';

/** Which connector a seat's calls go through. Chat and moderation come in and go out through Streamer.bot. */
const SEAT_CONNECTOR: Readonly<Record<string, ConnectorId>> = {
  [OBS_SEAT]: 'obs',
  [CHAT_SEAT]: 'streamerbot',
  [MODERATION_SEAT]: 'streamerbot',
};

/** The connector a seat needs, or null for a seat that needs none (the notebook, the data seat). */
export function seatConnector(seat: string): ConnectorId | null {
  return Object.prototype.hasOwnProperty.call(SEAT_CONNECTOR, seat) ? SEAT_CONNECTOR[seat]! : null;
}

/** The one answer of a locked call: "OBS is not connected". */
export function notConnected(id: ConnectorId): string {
  return `${CONNECTORS.find((c) => c.id === id)!.name} is not connected`;
}

/** Every connector seat that is locked under these flags, with its reason (`notConnected`). */
export function seatLocks(health: ConnectorHealth): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [seat, id] of Object.entries(SEAT_CONNECTOR)) if (!health[id]) out[seat] = notConnected(id);
  return out;
}
