/** The app's link issues follow Stream mode, read the one way the nav reads it. */
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ streamingNow: true }));
vi.mock('../store/connection.ts', () => ({
  useConnection: (pick: (s: unknown) => unknown) => pick({ daemon: 'connected', health: { version: '1', streamerBot: { connected: false } }, lastError: null }),
}));
vi.mock('../store/obsScene.ts', () => ({ useObsScene: (pick: (s: unknown) => unknown) => pick({ snapshot: null }) }));
vi.mock('./useModule.ts', () => ({ useModule: () => true }));
vi.mock('../pages/settings/panels/screenshotNotice.ts', () => ({ useScreenshotNotice: () => [] }));
vi.mock('../adapters/links.ts', () => ({ streamerBotLink: () => ({ state: 'disconnected' }) }));
vi.mock('./useStreamerFacts.ts', () => ({ useStreamerFacts: () => ({ setUp: true, streamingNow: h.streamingNow }) }));
import { useSystemIssues } from './useSystemIssues.ts';

beforeEach(() => { h.streamingNow = true; });

it('Stream mode on: Streamer.bot not connected is an issue, as today', () => {
  expect(useSystemIssues().map((i) => i.id)).toEqual(['streamer-bot']);
});

it('Stream mode off: the stream links are closed on purpose, so there is no issue and no banner', () => {
  h.streamingNow = false;
  expect(useSystemIssues()).toEqual([]);
});
