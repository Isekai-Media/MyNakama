/** With Stream mode off, the Streamer.bot and OBS tiles read Off, not Disconnected or Unknown. */
import { expect, it } from 'vitest';
import type { TileProps } from '../../adapters/links.ts';
import { STREAM_OFF_LABEL, streamTiles } from './streamTiles.ts';

const TILES: TileProps[] = [
  { icon: 'monitor', name: 'App', detail: 'Nakama daemon', state: 'connected' },
  { icon: 'link', name: 'Streamer.bot', detail: 'Stream integration', state: 'disconnected' },
  { icon: 'video', name: 'OBS', detail: 'Broadcast software', state: 'unknown' },
];

it('Stream mode off: the two stream tiles read Off in the quiet tone; the app tile is untouched', () => {
  expect(STREAM_OFF_LABEL).toBe('Off');
  const off = streamTiles(TILES, false);
  expect(off[0]).toBe(TILES[0]);
  expect(off.slice(1).map((t) => [t.name, t.state, t.stateLabel])).toEqual([['Streamer.bot', 'unknown', 'Off'], ['OBS', 'unknown', 'Off']]);
});

it('Stream mode on: today\'s states return as the adapter gives them', () => {
  expect(streamTiles(TILES, true)).toEqual(TILES);
});

it('a desktop install (the app tile alone) is the same either way', () => {
  expect(streamTiles(TILES.slice(0, 1), false)).toEqual(TILES.slice(0, 1));
});
