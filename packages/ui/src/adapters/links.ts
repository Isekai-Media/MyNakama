/**
 * Adapters: what the daemon says, turned into what a kit component takes (docs/ui/ARCHITECTURE.md). An adapter is a
 * pure function: no React, no store, no fetch. A screen reads its stores, calls the adapter, and hands the answer
 * to the kit component.
 *
 * This file: the outside links (the daemon, Streamer.bot, OBS) as the kit's LinkState, and Overview's strip of
 * connection tiles built from them.
 */
import type { ComponentProps } from 'react';
import type { ConnectionTile, LinkState } from '@nakama/kit';
import type { DaemonHealth } from '../api/health.ts';
import type { ObsSceneSnapshot } from '../api/obsScenes.ts';
import type { DaemonState } from '../store/connection.ts';

/** A link's state, with a word of its own when the kit's word for that state would mislead. */
interface LinkView {
  state: LinkState;
  stateLabel?: string;
}

/** The app's link to its own daemon: the same three words. */
function daemonLink(daemon: DaemonState): LinkView {
  return { state: daemon };
}

/** Streamer.bot's link as the daemon reports it; unknown until the daemon itself answers. */
export function streamerBotLink(daemon: DaemonState, health: DaemonHealth | null): LinkView {
  if (daemon !== 'connected' || !health) return { state: 'unknown' };
  return { state: health.sbState ?? (health.sbConnected ? 'connected' : 'disconnected') };
}

/**
 * OBS as the daemon sees it. OBS simply not being open is not a fault (it reads "Not open", idle); a refused
 * password or a wrong port is a broken link (kit SPEC.md, Adoption notes).
 */
export function obsLink(daemon: DaemonState, obs: ObsSceneSnapshot | null): LinkView {
  if (daemon !== 'connected' || !obs) return { state: 'unknown' };
  if (obs.state === 'connected') return { state: 'connected' };
  if (!obs.problem) return { state: 'unknown' };
  return obs.problem === 'unreachable' ? { state: 'unknown', stateLabel: 'Not open' } : { state: 'disconnected' };
}

interface LinksInput {
  daemon: DaemonState;
  health: DaemonHealth | null;
  obs: ObsSceneSnapshot | null;
  /** The streamer profile's surfaces are shown (lib/profile.ts); a desktop install has no stream links. */
  streamer: boolean;
}

export type TileProps = ComponentProps<typeof ConnectionTile>;

/** Overview's connection strip: the app always, then the two stream links on a streamer install. */
export function connectionTiles({ daemon, health, obs, streamer }: LinksInput): TileProps[] {
  const app: TileProps = { icon: 'monitor', name: 'App', detail: health ? `Nakama daemon v${health.version}` : 'Nakama daemon', ...daemonLink(daemon) };
  if (!streamer) return [app];
  return [
    app,
    { icon: 'link', name: 'Streamer.bot', detail: 'Stream integration', ...streamerBotLink(daemon, health) },
    { icon: 'video', name: 'OBS', detail: 'Broadcast software', ...obsLink(daemon, obs) },
  ];
}
