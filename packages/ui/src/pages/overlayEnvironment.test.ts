/** The overlay applies the environment the studio saved for its world when it loads: the OBS source
 *  and the studio's preview read the same setting, so both show what the streamer chose. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), seed: [] as unknown[], set: vi.fn(), effects: [] as Array<() => unknown> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  // A render's state: the seeded value (what an earlier render stored), else the initial one.
  useState: (init: unknown) => [h.seed.length > 0 ? h.seed.shift() : init, h.set],
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../api/streamerSetup.ts', () => ({ getStreamerSetup: h.get }));
import { applyEnvironment, useOverlayEnvironment } from './overlayEnvironment.ts';

const view = (shadowOff: string[], facecamRect: { x: number; y: number; w: number; h: number } | null = null) => ({ due: false, done: [], overlayWorld: null, overlaySize: null, shadowOff, facecamRect, remaining: [] });
const canvas = { w: 2560, h: 1440 };
const runEffects = () => { for (const fn of h.effects) fn(); h.effects = []; };

beforeEach(() => { h.get.mockReset(); h.set.mockReset(); h.seed = []; h.effects = []; });

it('the stage shadow follows the saved switch for this world', () => {
  const stage = { setStageShadow: vi.fn() };
  applyEnvironment(stage, view(['facecam']), 'facecam', canvas);
  applyEnvironment(stage, view(['facecam']), 'obs_stage_wood', canvas);
  expect(stage.setStageShadow.mock.calls).toEqual([[false], [true]]);
});

it('no world, no setting yet, or an engine without the hook: nothing is told', () => {
  const stage = { setStageShadow: vi.fn() };
  applyEnvironment(stage, view(['facecam']), null, canvas);
  applyEnvironment(stage, null, 'facecam', canvas);
  expect(stage.setStageShadow).not.toHaveBeenCalled();
  expect(() => applyEnvironment({}, view(['facecam']), 'facecam', canvas)).not.toThrow();
});

it('the page reads the setting for its world, and once it is in and the stage is ready, tells the stage', async () => {
  const saved = view(['facecam']);
  h.get.mockResolvedValue(saved);
  const stage = { setStageShadow: vi.fn() };
  useOverlayEnvironment(stage, 'facecam', true, canvas);
  runEffects();
  await vi.waitFor(() => expect(h.set).toHaveBeenCalledWith(saved));
  expect(stage.setStageShadow).not.toHaveBeenCalled();
  h.seed = [saved];
  useOverlayEnvironment(stage, 'facecam', false, canvas);
  runEffects();
  expect(stage.setStageShadow).not.toHaveBeenCalled();
  h.seed = [saved];
  useOverlayEnvironment(stage, 'facecam', true, canvas);
  runEffects();
  expect(stage.setStageShadow).toHaveBeenCalledWith(false);
});

it('without a world in the link the page reads nothing, and a failed read leaves the stage as it is', async () => {
  useOverlayEnvironment({ setStageShadow: vi.fn() }, null, true, canvas);
  runEffects();
  expect(h.get).not.toHaveBeenCalled();
  h.get.mockRejectedValue(new Error('daemon gone'));
  useOverlayEnvironment({ setStageShadow: vi.fn() }, 'facecam', true, canvas);
  runEffects();
  await Promise.resolve();
  expect(h.set).not.toHaveBeenCalled();
});

it('the face-cam frame: the saved rectangle, or null for the world default, with the page\u2019s own canvas', () => {
  const stage = { setFacecamRect: vi.fn() };
  applyEnvironment(stage, view([], { x: 1877, y: 1037, w: 640, h: 360 }), 'obs_stage_facecam', canvas);
  applyEnvironment(stage, view([]), 'obs_stage_facecam', canvas);
  expect(stage.setFacecamRect.mock.calls).toEqual([[{ x: 1877, y: 1037, w: 640, h: 360 }, canvas], [null, canvas]]);
  applyEnvironment(stage, view([]), 'obs_stage_facecam', null);
  expect(stage.setFacecamRect).toHaveBeenCalledTimes(2);
});
