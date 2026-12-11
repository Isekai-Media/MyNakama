/** The studio's live-in-OBS switch (one dragon source): while an OBS source is connected the preview rests, the OBS
 *  dragon's state is read from the daemon, and the controls go to the relay; with none, the preview is unchanged. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ effects: [] as Array<() => unknown>, seed: [] as unknown[], set: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [h.seed.length > 0 ? h.seed.shift() : init, h.set],
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
  useMemo: (fn: () => unknown) => fn(),
}));
import { STUDIO_STATE_POLL_MS, restPreview, useStudioControl, type StudioApi } from './useStudioControl.ts';
import { NOTHING } from '../../lib/previewBridge.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

const preview = (ready = true): PreviewBridge => ({
  frame: { current: null }, can: { ...NOTHING, say: true }, onLoad: vi.fn(), play: vi.fn(), hour: vi.fn(), say: vi.fn(), showcase: vi.fn(),
  camera: vi.fn(), resetCamera: vi.fn(), shadow: vi.fn(), facecam: vi.fn(), dormant: vi.fn(), broadcastAudio: vi.fn(),
  readout: null, reaction: null, ready, loads: {}, state: null, attempt: 0,
});
const r = (id: string, source: string) => ({ id, source, since: 0 });
const api = (): StudioApi & { post: ReturnType<typeof vi.fn>; state: ReturnType<typeof vi.fn> } => ({
  post: vi.fn().mockResolvedValue(1),
  state: vi.fn().mockResolvedValue({ live: true, watching: true, state: null, reaction: null, loads: {} }),
});
const OBS = [r('r1', 'preview'), r('r2', 'overlay')];

beforeEach(() => { h.effects = []; h.seed = []; h.set.mockReset(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('with no OBS source the studio is unchanged: the preview’s own controls, awake, nothing polled', () => {
  const b = preview();
  const a = api();
  const out = useStudioControl(b, [r('r1', 'preview')], { unlocked: true }, a);
  for (const fn of h.effects) fn();
  expect(out.live).toBe(false);
  expect(out.control).toBe(b);
  expect(b.dormant).toHaveBeenCalledWith(false);
  vi.advanceTimersByTime(STUDIO_STATE_POLL_MS * 3);
  expect(a.state).not.toHaveBeenCalled();
});

it('live in OBS once the studio is unlocked: the preview rests (the count is not this hook’s: liveConnections.ts)', () => {
  const b = preview();
  const out = useStudioControl(b, OBS, { unlocked: true }, api());
  for (const fn of h.effects) fn();
  expect(out.live).toBe(true);
  expect(out).not.toHaveProperty('label');
  expect(b.dormant).toHaveBeenCalledWith(true);
});

it('still loading, the preview is not rested (its load is the studio’s unlock); nor before it answered', () => {
  const b = preview();
  useStudioControl(b, OBS, { unlocked: false }, api());
  for (const fn of h.effects) fn();
  expect(b.dormant).toHaveBeenCalledWith(false);
  h.effects = [];
  const c = preview(false);
  useStudioControl(c, OBS, { unlocked: true }, api());
  for (const fn of h.effects) fn();
  expect(c.dormant).not.toHaveBeenCalled();
});

it('live, the OBS dragon’s state is read from the daemon on a short poll, and the poll stops on the cleanup', async () => {
  const a = api();
  useStudioControl(preview(), OBS, { unlocked: true }, a);
  const stops = h.effects.map((fn) => fn()).filter((x): x is () => void => typeof x === 'function');
  expect(a.state).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(STUDIO_STATE_POLL_MS * 2);
  expect(a.state).toHaveBeenCalledTimes(3);
  expect(h.set).toHaveBeenCalledWith(expect.objectContaining({ live: true, watching: true }));
  for (const stop of stops) stop();
  await vi.advanceTimersByTimeAsync(STUDIO_STATE_POLL_MS * 2);
  expect(a.state).toHaveBeenCalledTimes(3);
});

it('live, a control goes to the daemon’s relay as one studio op; a refused op (OBS just left) is swallowed', async () => {
  const a = api();
  a.post.mockRejectedValueOnce(new Error('not live'));
  const b = preview();
  const out = useStudioControl(b, OBS, { unlocked: true }, a);
  out.control.play('wave');
  out.control.shadow(false);
  await Promise.resolve();
  expect(a.post.mock.calls.map((x) => x[0])).toEqual([{ op: 'play', clip: 'wave' }, { op: 'shadow', on: false }]);
  expect(b.play).not.toHaveBeenCalled();
});

it('relay(op) sends any studio op, the world among them', () => {
  const a = api();
  const out = useStudioControl(preview(), OBS, { unlocked: true }, a);
  out.relay({ op: 'world', world: 'obs_stage_wood' });
  expect(a.post).toHaveBeenCalledWith({ op: 'world', world: 'obs_stage_wood' });
});

/** The one rule for the preview's rest (Nakama talks A): live in OBS, or the studio hidden behind another section; never
 *  while the studio is still loading (the load is its unlock, and a resting preview would starve it). */
it('the rest rule: OBS live or hidden, once loaded; awake otherwise', () => {
  expect(restPreview({ live: false, unlocked: true, hidden: false })).toBe(false);
  expect(restPreview({ live: true, unlocked: true, hidden: false })).toBe(true);
  expect(restPreview({ live: false, unlocked: true, hidden: true })).toBe(true);
  expect(restPreview({ live: true, unlocked: true, hidden: true })).toBe(true);
  expect(restPreview({ live: false, unlocked: false, hidden: true })).toBe(false);
  expect(restPreview({ live: true, unlocked: false, hidden: false })).toBe(false);
});

it('hidden behind another section, the preview rests; shown again it wakes (no reload: the same bridge)', () => {
  const b = preview();
  useStudioControl(b, [r('r1', 'preview')], { unlocked: true, hidden: true }, api());
  for (const fn of h.effects) fn();
  expect(b.dormant).toHaveBeenLastCalledWith(true);
  h.effects = [];
  useStudioControl(b, [r('r1', 'preview')], { unlocked: true, hidden: false }, api());
  for (const fn of h.effects) fn();
  expect(b.dormant).toHaveBeenLastCalledWith(false);
});

it('hidden while live in OBS: the relay and the OBS poll carry on (hidden is not closed)', async () => {
  const a = api();
  const out = useStudioControl(preview(), OBS, { unlocked: true, hidden: true }, a);
  for (const fn of h.effects) fn();
  await vi.advanceTimersByTimeAsync(STUDIO_STATE_POLL_MS);
  expect(a.state).toHaveBeenCalledTimes(2);
  out.control.play('wave');
  expect(a.post).toHaveBeenCalledWith({ op: 'play', clip: 'wave' });
});

/** The spoken reply plays once: the preview speaks broadcast replies exactly while no OBS page is connected, told once
 *  the studio has loaded (its renderer list read); before that, the preview's own default holds (muted). */
it('no OBS page: once loaded, the preview is told to speak', () => {
  const b = preview();
  useStudioControl(b, [r('r1', 'preview')], { unlocked: true }, api());
  for (const fn of h.effects) fn();
  expect(b.broadcastAudio).toHaveBeenLastCalledWith(true);
});

it('an OBS page connected: the preview is told to stay silent (the OBS dragon speaks)', () => {
  const b = preview();
  useStudioControl(b, OBS, { unlocked: true }, api());
  for (const fn of h.effects) fn();
  expect(b.broadcastAudio).toHaveBeenLastCalledWith(false);
});

it('hidden behind another section with no OBS page, it still speaks (the voice is the point)', () => {
  const b = preview();
  useStudioControl(b, [r('r1', 'preview')], { unlocked: true, hidden: true }, api());
  for (const fn of h.effects) fn();
  expect(b.broadcastAudio).toHaveBeenLastCalledWith(true);
  expect(b.dormant).toHaveBeenLastCalledWith(true);
});

it('before the studio has loaded, or before the preview answered, nothing is said: the preview stays muted', () => {
  const b = preview();
  useStudioControl(b, [r('r1', 'preview')], { unlocked: false }, api());
  for (const fn of h.effects) fn();
  expect(b.broadcastAudio).not.toHaveBeenCalled();
  h.effects = [];
  const c = preview(false);
  useStudioControl(c, [r('r1', 'preview')], { unlocked: true }, api());
  for (const fn of h.effects) fn();
  expect(c.broadcastAudio).not.toHaveBeenCalled();
});

it('a voice audition stays the studio\u2019s own, live in OBS or not', () => {
  const b = preview();
  const a = api();
  const out = useStudioControl(b, OBS, { unlocked: true }, a);
  out.control.say('hello');
  expect(b.say).toHaveBeenCalledWith('hello');
  expect(a.post).not.toHaveBeenCalled();
});
