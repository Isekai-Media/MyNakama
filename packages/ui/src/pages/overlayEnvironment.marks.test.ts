/**
 * The OBS environment's hand-off reaches the stage by the face-cam rect's path (slice B; slice C reads it): the overlay
 * page's `useOverlayEnvironment` tells the stage hook `setMarkedSources` the LIVE scene's marked sources, from the
 * obs.scene feed and the saved marks, again when either changes, and nothing on a stage without the hook or not ready.
 */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>,
  feed: null as null | ((s: unknown) => void),
  watch: vi.fn(),
  stop: vi.fn(),
  get: vi.fn(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [init, () => undefined],
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../api/streamerSetup.ts', () => ({ getStreamerSetup: h.get }));
vi.mock('../api/obsScenes.ts', async (original) => ({
  ...(await original<typeof import('../api/obsScenes.ts')>()),
  watchObsScenes: (cb: (s: unknown) => void) => { h.watch(); h.feed = cb; return h.stop; },
}));
import { useOverlayEnvironment } from './overlayEnvironment.ts';

const canvas = { w: 2560, h: 1440 };
const cam = { x: 2100, y: 900, w: 400, h: 225 };
const snapshot = (revision: number, visible = true) => ({
  revision, state: 'connected', scene: 'Live', scenes: ['Live'], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {},
  sources: { scene: 'Live', canvas, sources: [{ id: 1, name: 'Face Cam', rect: cam, visible }, { id: 2, name: 'Box', rect: cam, visible: true }] },
});
const setup = (sourceMarks: unknown) => ({ due: false, done: [], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, sourceMarks, remaining: [] });
const runEffects = () => { const fns = h.effects; h.effects = []; return fns.map((fn) => fn()); };

beforeEach(() => { h.effects = []; h.feed = null; h.watch.mockReset(); h.stop.mockReset(); h.get.mockReset(); });

it('the live scene\'s marked sources reach setMarkedSources, and again when the feed or the marks change', async () => {
  h.get.mockResolvedValue(setup({ Live: { 'Face Cam': 'perch' } }));
  const setMarkedSources = vi.fn();
  useOverlayEnvironment({ setMarkedSources }, 'obs_stage_facecam', true, canvas);
  const cleanups = runEffects();
  expect(h.watch).toHaveBeenCalledTimes(1);
  h.feed!(snapshot(1));
  await vi.waitFor(() => expect(setMarkedSources).toHaveBeenLastCalledWith({ scene: 'Live', canvas, marked: [{ name: 'Face Cam', mark: 'perch', rect: cam }] }));
  const told = setMarkedSources.mock.calls.length;
  // A new mark saved in the Studio, read on the next OBS change.
  h.get.mockResolvedValue(setup({ Live: { 'Face Cam': 'perch', Box: 'obstacle' } }));
  h.feed!(snapshot(2));
  await vi.waitFor(() => expect(setMarkedSources.mock.calls.at(-1)![0].marked).toHaveLength(2));
  // The face cam hidden in OBS drops out.
  h.feed!(snapshot(3, false));
  await vi.waitFor(() => expect(setMarkedSources.mock.calls.at(-1)![0].marked).toEqual([{ name: 'Box', mark: 'obstacle', rect: cam }]));
  expect(setMarkedSources.mock.calls.length).toBeGreaterThan(told);
  // OBS gone: an empty hand-off.
  h.feed!({ revision: 0, state: 'unknown', scene: null, scenes: [], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {}, problem: 'unreachable' });
  expect(setMarkedSources).toHaveBeenLastCalledWith({ scene: '', canvas: { w: 0, h: 0 }, marked: [] });
  for (const c of cleanups) if (typeof c === 'function') c();
  expect(h.stop).toHaveBeenCalled();
});

it('a stage without the hook, or not ready, subscribes to nothing and reads nothing for the marks', () => {
  h.get.mockResolvedValue(setup({}));
  useOverlayEnvironment({ setStageShadow: vi.fn() }, 'obs_stage_facecam', true, canvas);
  useOverlayEnvironment({ setMarkedSources: vi.fn() }, 'obs_stage_facecam', false, canvas);
  runEffects();
  expect(h.watch).not.toHaveBeenCalled();
  // The only setup reads are the environment's own (shadow, face-cam frame), one per page.
  expect(h.get).toHaveBeenCalledTimes(2);
});
