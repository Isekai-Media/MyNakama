/** The Overview's connection strip under Stream mode: pure, so the page stays a thin render. */
import type { TileProps } from '../../adapters/links.ts';

/** What a stream tile reads while Stream mode is off: the links are closed on purpose, not broken. */
export const STREAM_OFF_LABEL = 'Off';

/** The strip as `connectionTiles` gives it, the app's tile first. With Stream mode off, every tile after the app's
 *  (Streamer.bot, OBS) reads Off in the quiet tone; on, today's states stand. */
export function streamTiles(tiles: readonly TileProps[], streamingNow: boolean): TileProps[] {
  if (streamingNow) return [...tiles];
  return tiles.map((t, i) => (i === 0 ? t : { ...t, state: 'unknown', stateLabel: STREAM_OFF_LABEL }));
}
