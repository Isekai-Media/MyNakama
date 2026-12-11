/** Going live or off air with the Studio open (fox-load round 2): a live `profile.changed` carries the facts but not
 *  the modules' states, so a flip of `streamingNow` reads the profile again and the preview follows the OBS module. */
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ ref: undefined as { current: unknown } | undefined, load: vi.fn(async () => undefined) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  // One component instance: its ref lives across renders, and an effect runs when the render asks for it.
  useState: (init: () => unknown) => [(h.ref ??= init() as { current: unknown })],
  useEffect: (run: () => void) => { run(); },
}));
vi.mock('../../store/profile.ts', () => ({ useProfile: { getState: () => ({ load: h.load }) } }));
import { useStagePreview } from './useStagePreview.ts';
import { factsSnapshot } from '../../shell/moduleSnapshot.fixture.ts';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

const running = (snap: ProfileSnapshotV2): ProfileSnapshotV2 => ({ ...snap, modules: snap.modules.map((m) => (m.id === 'obs-overlay' ? { ...m, state: 'running' } : m)) });
const OFF_AIR = factsSnapshot({ streamerSetUp: true, streamingNow: false });
/** What the live event leaves on going live: the new facts over the last answer, the module still stopped. */
const EVENT_LIVE = { ...OFF_AIR, facts: { ...OFF_AIR.facts!, streamingNow: true } };

beforeEach(() => { h.ref = undefined; h.load.mockClear(); });

it('the first answer is not a flip, and an unchanged one reads nothing', () => {
  expect(useStagePreview(undefined)).toBe(false);
  expect(useStagePreview(OFF_AIR)).toBe(false);
  expect(useStagePreview(OFF_AIR)).toBe(false);
  expect(h.load).not.toHaveBeenCalled();
});

it('going live with the Studio open: the stale module state is read again, and the preview follows the answer', () => {
  useStagePreview(OFF_AIR);
  expect(useStagePreview(EVENT_LIVE)).toBe(false);
  expect(h.load).toHaveBeenCalledTimes(1);
  expect(useStagePreview(running(EVENT_LIVE))).toBe(true);
  expect(h.load).toHaveBeenCalledTimes(1);
});

it('going off air with the Studio open reads it again too', () => {
  const live = running(factsSnapshot({ streamerSetUp: true, streamingNow: true }));
  expect(useStagePreview(live)).toBe(true);
  useStagePreview({ ...live, facts: { ...live.facts!, streamingNow: false } });
  expect(h.load).toHaveBeenCalledTimes(1);
});
