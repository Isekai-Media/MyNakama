/** The streamer setup's state in the panel: read from the daemon, opened from the Streamer tab, and
 *  left once (leaving ends a due setup for good). */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/streamerSetup.ts', () => ({ getStreamerSetup: h.get, patchStreamerSetup: h.put }));
import { useStreamerSetup } from './streamerSetup.ts';
import type { StreamerSetupView } from '../api/streamerSetup.ts';

const view = (o: Partial<StreamerSetupView> = {}): StreamerSetupView => ({ due: true, done: [], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, remaining: ['stage', 'obs', 'chat'], ...o });
beforeEach(() => {
  h.get.mockReset(); h.put.mockReset();
  useStreamerSetup.setState({ view: null, opened: false });
});

it('loads what the daemon says', async () => {
  h.get.mockResolvedValue(view());
  await useStreamerSetup.getState().load();
  expect(useStreamerSetup.getState().view?.due).toBe(true);
});

it('an unreachable daemon leaves it unknown (the app is never blocked by the setup)', async () => {
  h.get.mockRejectedValue(new Error('offline'));
  await useStreamerSetup.getState().load();
  expect(useStreamerSetup.getState().view).toBeNull();
});

it("a patch keeps the daemon's answer", async () => {
  h.put.mockResolvedValue(view({ done: ['stage'], remaining: ['obs', 'chat'] }));
  await useStreamerSetup.getState().patch({ finished: 'stage' });
  expect(h.put).toHaveBeenCalledWith({ finished: 'stage' });
  expect(useStreamerSetup.getState().view?.done).toEqual(['stage']);
});

it('opened from the Streamer tab; leaving closes it and ends a due setup', async () => {
  useStreamerSetup.setState({ view: view() });
  useStreamerSetup.getState().open();
  expect(useStreamerSetup.getState().opened).toBe(true);
  h.put.mockResolvedValue(view({ due: false }));
  await useStreamerSetup.getState().leave();
  expect(h.put).toHaveBeenCalledWith({ due: false });
  expect(useStreamerSetup.getState()).toMatchObject({ opened: false, view: { due: false } });
});

it('leaving a setup that is not due only closes it', async () => {
  useStreamerSetup.setState({ view: view({ due: false }), opened: true });
  await useStreamerSetup.getState().leave();
  expect(h.put).not.toHaveBeenCalled();
  expect(useStreamerSetup.getState().opened).toBe(false);
});
