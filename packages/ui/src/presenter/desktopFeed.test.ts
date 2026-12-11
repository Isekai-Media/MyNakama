/** My side of the seam: the shell's window feed, shaped as the engine's DesktopFeed. */
import { expect, it } from 'vitest';
import { LiveDesktopFeed, parseFeedSnapshot } from './desktopFeed.ts';
import { desktopPresenter } from '../avatar/stage/presenters/desktopPresenter.ts';

const snapshot = {
  screen: { widthPx: 2560, heightPx: 1440 },
  workArea: { x: 0, y: 0, width: 2560, height: 1392 },
  windows: [{ id: '4711', x: 100, y: 200, width: 800, height: 600, z: 0, maximised: false, fullscreen: false }],
  foregroundFullscreen: false,
};

it('before the first snapshot, it reads the window it is in', () => {
  const feed = new LiveDesktopFeed({ widthPx: 1280, heightPx: 680 });
  expect(feed.screen()).toEqual({ widthPx: 1280, heightPx: 680 });
  expect(feed.workArea()).toEqual({ x: 0, y: 0, width: 1280, height: 680 });
  expect(feed.windows()).toEqual([]);
});

it('serves the latest snapshot synchronously, as the engine reads it', () => {
  const feed = new LiveDesktopFeed({ widthPx: 1, heightPx: 1 });
  expect(feed.update(snapshot)).toBe(true);
  expect(feed.screen()).toEqual({ widthPx: 2560, heightPx: 1440 });
  expect(feed.workArea()).toEqual({ x: 0, y: 0, width: 2560, height: 1392 });
  expect(feed.windows()).toEqual(snapshot.windows);
});

it('the engine\'s desktop presenter reads the taskbar\'s top from it as the ground', () => {
  const feed = new LiveDesktopFeed({ widthPx: 1, heightPx: 1 });
  feed.update(snapshot);
  const { config } = desktopPresenter(feed).declare({ widthPx: 2560, heightPx: 1440 }, 96);
  expect(config.groundLinePx).toBe(48);
  expect(config.ceilingPx).toBe(0);
});

it('refuses a malformed snapshot and keeps the last good one', () => {
  const feed = new LiveDesktopFeed({ widthPx: 1, heightPx: 1 });
  feed.update(snapshot);
  expect(feed.update({ screen: 'big' })).toBe(false);
  expect(feed.windows()).toHaveLength(1);
});

it('drops a malformed window from an otherwise good snapshot', () => {
  const parsed = parseFeedSnapshot({ ...snapshot, windows: [...snapshot.windows, { id: 7, x: 'a' }] });
  expect(parsed?.windows).toHaveLength(1);
});

it('tells the engine when the windows change, and only then (the engine contract\'s onChange)', () => {
  const feed = new LiveDesktopFeed({ widthPx: 1, heightPx: 1 });
  let calls = 0;
  const stop = feed.onChange(() => { calls++; });
  feed.update(snapshot);
  feed.update(snapshot); // the same snapshot: no change
  feed.update({ ...snapshot, windows: [] });
  expect(calls).toBe(2);
  stop();
  feed.update(snapshot);
  expect(calls).toBe(2);
});
