/**
 * The overlay's marks reads are coalesced (review finding 9): one read in flight, at most one refresh pending, a response
 * older than the newest applied is discarded, a read that hangs is given up after MARKS_READ_TIMEOUT_MS, and disposal
 * aborts the read in flight and stops the refresh timer.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
type Call = { signal: AbortSignal; resolve: (v: unknown) => void };
const h = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>,
  feed: null as null | ((s: unknown) => void),
  stop: vi.fn(),
  calls: [] as Call[],
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
// The fake read never honours its signal: a late answer still arrives, as a slow endpoint's would.
vi.mock('../api/streamerSetup.ts', () => ({
  getStreamerSetup: (signal: AbortSignal) => new Promise((resolve) => { h.calls.push({ signal, resolve }); }),
}));
vi.mock('../api/obsScenes.ts', async (original) => ({
  ...(await original<typeof import('../api/obsScenes.ts')>()),
  watchObsScenes: (cb: (s: unknown) => void) => { h.feed = cb; return h.stop; },
}));
import { MARKS_REFRESH_MS, MARKS_READ_TIMEOUT_MS, useMarkedSources } from './overlayEnvironment.ts';

const canvas = { w: 1920, h: 1080 };
const box = { x: 100, y: 100, w: 300, h: 200 };
const snapshot = (revision: number) => ({
  revision, state: 'connected', scene: 'Live', scenes: ['Live'], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {},
  sources: { scene: 'Live', canvas, sources: [{ id: 2, name: 'Box', rect: box, visible: true }] },
});
const view = (sourceMarks: unknown) => ({ due: false, done: [], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, sourceMarks, remaining: [] });
const OBSTACLE = { Live: { Box: 'obstacle' } };
const flush = () => vi.advanceTimersByTimeAsync(0);

function mount() {
  const setMarkedSources = vi.fn();
  useMarkedSources({ setMarkedSources }, true);
  const cleanups = h.effects.map((fn) => fn());
  h.effects = [];
  return { setMarkedSources, dispose: () => { for (const c of cleanups) if (typeof c === 'function') c(); } };
}
const lastMarked = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0].marked;

beforeEach(() => { vi.useFakeTimers(); h.effects = []; h.feed = null; h.stop.mockReset(); h.calls = []; });
afterEach(() => { vi.useRealTimers(); });

it('reversed answers: an older read resolving last never clears the obstacle a newer read applied', async () => {
  const { setMarkedSources, dispose } = mount();
  expect(h.calls).toHaveLength(1); // the first read hangs
  h.feed!(snapshot(1)); // an OBS change asks for a refresh while it hangs
  await vi.advanceTimersByTimeAsync(MARKS_READ_TIMEOUT_MS + 1); // the hung read is given up; the refresh runs
  expect(h.calls[0]!.signal.aborted).toBe(true);
  expect(h.calls).toHaveLength(2);
  h.calls[1]!.resolve(view(OBSTACLE)); // the newer read saw the obstacle saved in the Studio
  await flush();
  expect(lastMarked(setMarkedSources)).toEqual([{ name: 'Box', mark: 'obstacle', rect: box }]);
  h.calls[0]!.resolve(view({})); // the old answer, from before the save, arrives last
  await flush();
  expect(lastMarked(setMarkedSources)).toEqual([{ name: 'Box', mark: 'obstacle', rect: box }]);
  dispose();
});

it('a source drag burst makes at most two reads: the one in flight and one pending refresh', async () => {
  const { dispose } = mount();
  for (let r = 1; r <= 20; r += 1) h.feed!(snapshot(r));
  await vi.advanceTimersByTimeAsync(MARKS_READ_TIMEOUT_MS - 1); // a slow endpoint, still inside the timeout
  expect(h.calls).toHaveLength(1);
  h.calls[0]!.resolve(view({}));
  await flush();
  expect(h.calls).toHaveLength(2); // the one pending refresh
  h.calls[1]!.resolve(view(OBSTACLE));
  await flush();
  expect(h.calls).toHaveLength(2); // nothing more queued behind it
  dispose();
});

it('disposal aborts the read in flight, stops the refresh timer, and a late answer tells the stage nothing', async () => {
  const { setMarkedSources, dispose } = mount();
  h.feed!(snapshot(1));
  const told = setMarkedSources.mock.calls.length;
  dispose();
  expect(h.calls[0]!.signal.aborted).toBe(true);
  expect(h.stop).toHaveBeenCalled();
  h.calls[0]!.resolve(view(OBSTACLE));
  await vi.advanceTimersByTimeAsync(MARKS_REFRESH_MS * 3);
  expect(h.calls).toHaveLength(1);
  expect(setMarkedSources.mock.calls.length).toBe(told);
});
