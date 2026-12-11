/**
 * The one connection state (the owner, 2026-11-14: "make sure that everything's showing synced").
 * The daemon reports every open `/avatar` socket; this says which of them is a live connection to the companion, how
 * many are, and what the header calls them. The studio header, the OBS tab's count and the OBS tab's list read this and
 * nothing else, so they cannot disagree.
 *
 * The rules, one per kind of socket:
 * - an OBS source (`overlay`), the desktop presenter and any kind this build does not know: live while connected;
 * - `listen` (the app's voice player, open whenever the window is): live only while the persona is listening
 *   (voice/listenState.ts `listenLive`);
 * - a studio's own preview (`preview`, the Companion Studio's frame; `studio`, the Humanoid Studio's): shown and named
 *   as the studio's own, never counted. It is the studio looking at its own companion, and it rests while OBS is live.
 */
type Socket = { id: string; source: string; since: number };

interface LiveConnection extends Socket {
  /** What the list calls it. */
  name: string;
  /** It counts as a live connection (a green dot). */
  live: boolean;
  /** Why a connected socket is not live; null on a live one. */
  note: string | null;
}

export interface LiveConnections {
  /** Every socket the daemon reports, in its order: a stale one can still be closed. */
  rows: LiveConnection[];
  /** How many rows are live: the number every place shows. */
  count: number;
  /** The header's wording: "3 live · 2 OBS, listen". */
  label: string;
}

export const LISTEN_OFF_NOTE = 'off until the persona is on and listening';
export const OWN_PREVIEW_NOTE = 'the preview in the studio, not counted as live';

interface Kind {
  /** The list's name. */
  name: string;
  /** The header's word. */
  short: string;
  /** A studio's own preview: never a live connection. */
  own?: true;
}
const KINDS: Record<string, Kind> = {
  overlay: { name: 'Overlay', short: 'OBS' },
  listen: { name: 'Listen', short: 'listen' },
  presenter: { name: 'Desktop', short: 'desktop' },
  preview: { name: 'Studio preview', short: 'preview', own: true },
  studio: { name: 'Humanoid Studio preview', short: 'studio', own: true },
};
/** The header names the kinds in this order; a kind not listed comes after, as it arrived. */
const KIND_ORDER = ['overlay', 'listen', 'presenter'];
const LISTEN = 'listen';

const kindOf = (source: string): Kind => (Object.hasOwn(KINDS, source) ? KINDS[source]! : { name: source, short: source });

function row(socket: Socket, listening: boolean): LiveConnection {
  const kind = kindOf(socket.source);
  const note = kind.own ? OWN_PREVIEW_NOTE : socket.source === LISTEN && !listening ? LISTEN_OFF_NOTE : null;
  return { id: socket.id, source: socket.source, since: socket.since, name: kind.name, live: note === null, note };
}

function label(live: readonly LiveConnection[]): string {
  if (live.length === 0) return '0 live';
  const counts = new Map<string, number>();
  for (const c of live) counts.set(c.source, (counts.get(c.source) ?? 0) + 1);
  const place = (source: string): number => (KIND_ORDER.includes(source) ? KIND_ORDER.indexOf(source) : KIND_ORDER.length);
  const kinds = [...counts.keys()].sort((a, b) => place(a) - place(b));
  const parts = kinds.map((k) => (counts.get(k)! > 1 ? `${counts.get(k)} ${kindOf(k).short}` : kindOf(k).short));
  return `${live.length} live · ${parts.join(', ')}`;
}

/** The connection state for the daemon's renderer list; `listening` is whether the persona's conversation is on. */
export function liveConnections(renderers: readonly Socket[], listening: boolean): LiveConnections {
  const rows = renderers.map((socket) => row(socket, listening));
  const live = rows.filter((c) => c.live);
  return { rows, count: live.length, label: label(live) };
}
