/** Stream mode (the name everywhere; never "Streaming now"): only for a set-up streamer, showing the daemon's answer. */
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FactsError, STREAMER_NOT_SET_UP } from '../../api/facts.ts';
import { factsSnapshot } from '../../shell/moduleSnapshot.fixture.ts';
import { STREAM_MODE_LABEL, StreamModeSwitch, pressStreamMode } from './StreamModeSwitch.tsx';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

// A store read during renderToStaticMarkup is its initial state, so the profile's answer is served from here.
const mocks = vi.hoisted(() => ({ snapshot: undefined as unknown }));
vi.mock('../../store/profile.ts', async (original) => {
  const real = await original<typeof import('../../store/profile.ts')>();
  return { ...real, useProfile: (pick: (s: unknown) => unknown) => real.useProfile((s) => pick({ ...s, snapshot: mocks.snapshot })) };
});
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));

beforeEach(() => { mocks.snapshot = undefined; });
const render = () => renderToStaticMarkup(<StreamModeSwitch />);

it('a non-streamer sees no toggle, nor anyone before the daemon answers', () => {
  expect(render()).toBe('');
  mocks.snapshot = factsSnapshot({ streamerSetUp: false, streamingNow: false });
  expect(render()).toBe('');
});

it('a set-up streamer sees it, labelled in words, showing what the daemon holds', () => {
  mocks.snapshot = factsSnapshot({ streamerSetUp: true, streamingNow: false });
  const off = render();
  expect(off).toContain(`>${STREAM_MODE_LABEL}<`);
  expect(off).toContain('aria-checked="false"');
  mocks.snapshot = factsSnapshot({ streamerSetUp: true, streamingNow: true });
  expect(render()).toContain('aria-checked="true"');
});

it('a press asks the daemon and shows its answer at once', async () => {
  const answer = factsSnapshot({ streamerSetUp: true, streamingNow: true });
  const put = vi.fn(async () => answer);
  const apply = vi.fn<(s: ProfileSnapshotV2) => void>();
  await expect(pressStreamMode(true, apply, put)).resolves.toBeNull();
  expect(put).toHaveBeenCalledWith({ streamingNow: true });
  expect(apply).toHaveBeenCalledWith(answer);
});

it('a 409 leaves the page on the daemon\'s state and says, plainly, to set up first', async () => {
  const put = vi.fn(async () => { throw new FactsError('streamer_not_set_up', STREAMER_NOT_SET_UP); });
  const apply = vi.fn();
  await expect(pressStreamMode(true, apply, put)).resolves.toBe(STREAMER_NOT_SET_UP);
  expect(apply).not.toHaveBeenCalled();
});

it('it is called Stream mode, never "Streaming now", and marks itself data-stream-mode', () => {
  expect(STREAM_MODE_LABEL).toBe('Stream mode');
  mocks.snapshot = factsSnapshot({ streamerSetUp: true, streamingNow: false });
  const html = render();
  expect(html).toContain('data-stream-mode');
  expect(html).not.toMatch(/streaming now/i);
});
