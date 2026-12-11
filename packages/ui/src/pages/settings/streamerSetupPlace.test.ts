/** The Streamer tab for a user not set up: it shows only "Set up streamer mode", and the
 *  setup's test session opens, finishes on a pass, refuses on a fail, and is left when the place goes away. */
import { expect, it, vi } from 'vitest';
import { factsSnapshot, profileSnapshot } from '../../shell/moduleSnapshot.fixture.ts';
import { endTrial, startTrial, streamerPlace, TRIAL_KEEPALIVE_MS } from './streamerSetupPlace.ts';
import { SETTINGS_TABS, visibleTabs } from './tabs.ts';

const notSetUp = factsSnapshot({ streamerSetUp: false, streamingNow: false });
const setUp = factsSnapshot({ streamerSetUp: true, streamingNow: false });

it('the tabs read General, Desktop, Streamer, in that order, for every user', () => {
  expect(SETTINGS_TABS.map((t) => t.label)).toEqual(['General', 'Desktop', 'Streamer']);
  for (const snap of [notSetUp, setUp, profileSnapshot('desktop'), profileSnapshot('streamer'), profileSnapshot(null), undefined]) {
    expect(visibleTabs(snap).map((t) => t.to)).toEqual(['/settings', '/settings/desktop', '/settings/streamer']);
  }
});

it('the Streamer tab is the setup for a user not set up, and the full settings once set up', () => {
  expect(streamerPlace('/settings/streamer', notSetUp)).toBe('setup');
  expect(streamerPlace('/settings/streamer', profileSnapshot('desktop'))).toBe('setup');
  expect(streamerPlace('/settings/streamer', setUp)).toBe('tab');
  expect(streamerPlace('/settings/streamer', profileSnapshot('streamer'))).toBe('tab'); // an install older than profiles: everything shows
  expect(streamerPlace('/settings/streamer/', notSetUp)).toBe('setup');
  expect(streamerPlace('/settings', notSetUp)).toBe('tab');
  expect(streamerPlace('/settings/more/voice', notSetUp)).toBe('tab');
  // Before the daemon answers nothing is decided: no setup flashes on a streamer.
  expect(streamerPlace('/settings/streamer', undefined)).toBe('wait');
});

it('starting opens the test session; a refusal is one plain sentence', async () => {
  const open = vi.fn().mockResolvedValue({ open: true, setUp: false, passed: [] });
  expect(await startTrial(open)).toBeNull();
  expect(open).toHaveBeenCalledTimes(1);
  expect(await startTrial(vi.fn().mockRejectedValue(new Error('The daemon is not running.')))).toBe('The daemon is not running.');
});

it('a pass: finishing sets the streamer up and reloads the profile, so the full Streamer tab shows', async () => {
  const finish = vi.fn().mockResolvedValue({ open: false, setUp: true, passed: ['chat'] });
  const reload = vi.fn().mockResolvedValue(undefined);
  expect(await endTrial(finish, reload)).toBeNull();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('a fail: nothing is set up, the daemon sentence shows, and the profile is not reloaded', async () => {
  const finish = vi.fn().mockRejectedValue(new Error('Nothing connected yet.'));
  const reload = vi.fn();
  expect(await endTrial(finish, reload)).toBe('Nothing connected yet.');
  expect(reload).not.toHaveBeenCalled();
});

it('the setup keeps its test session open while it is on screen (well inside the daemon lease)', () => {
  expect(TRIAL_KEEPALIVE_MS).toBeLessThanOrEqual(60_000);
});
