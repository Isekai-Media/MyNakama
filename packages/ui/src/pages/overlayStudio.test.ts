/** The OBS page applies the studio's ops (one dragon source): each through the preview's own mapping (actOnPreview), a
 *  world through the page's world swap; anything unreadable is dropped. */
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ effects: [] as Array<() => unknown> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
  useRef: (init: unknown) => ({ current: init }),
}));
import { applyStudioOp, useStudioOps } from './overlayStudio.ts';

afterEach(() => { h.effects = []; });

it('a clip, the hour, the shadow and the face-cam frame reach the same stage hooks the preview uses', () => {
  const stage = { playClip: vi.fn(), setPreviewHour: vi.fn(), setStageShadow: vi.fn(), setFacecamRect: vi.fn() };
  const onWorld = vi.fn();
  expect(applyStudioOp(stage, { op: 'play', clip: 'wave' }, onWorld)).toBe(true);
  applyStudioOp(stage, { op: 'hour', hour: 6 }, onWorld);
  applyStudioOp(stage, { op: 'shadow', on: false }, onWorld);
  applyStudioOp(stage, { op: 'facecamRect', rect: null, canvasPx: { w: 2560, h: 1440 } }, onWorld);
  expect(stage.playClip).toHaveBeenCalledWith('wave');
  expect(stage.setPreviewHour).toHaveBeenCalledWith(6);
  expect(stage.setStageShadow).toHaveBeenCalledWith(false);
  expect(stage.setFacecamRect).toHaveBeenCalledWith(null, { w: 2560, h: 1440 });
  expect(onWorld).not.toHaveBeenCalled();
});

it('a world goes to the page’s world swap', () => {
  const onWorld = vi.fn();
  applyStudioOp({}, { op: 'world', world: 'obs_stage_wood' }, onWorld);
  applyStudioOp({}, { op: 'world', world: null }, onWorld);
  expect(onWorld.mock.calls).toEqual([['obs_stage_wood'], [null]]);
});

it('an unreadable op, a say or a dormant does nothing', () => {
  const stage = { previewSay: vi.fn(), setDormant: vi.fn(), playClip: vi.fn() };
  const onWorld = vi.fn();
  for (const op of [{ op: 'say', text: 'hi', voice: {} }, { op: 'dormant', on: true }, { op: 'play' }, { op: 'world', world: '../x' }, 'play']) {
    expect(applyStudioOp(stage, op, onWorld)).toBe(false);
  }
  expect(stage.previewSay).not.toHaveBeenCalled();
  expect(stage.setDormant).not.toHaveBeenCalled();
  expect(stage.playClip).not.toHaveBeenCalled();
  expect(onWorld).not.toHaveBeenCalled();
});

it('the page subscribes to the studio’s ops and applies each; the stop is returned for the cleanup', () => {
  let deliver: (op: unknown) => void = () => undefined;
  const stop = vi.fn();
  const stage = { playClip: vi.fn(), onStudioOp: (cb: (op: unknown) => void) => { deliver = cb; return stop; } };
  useStudioOps(stage, vi.fn());
  const cleanup = h.effects[0]!() as () => void;
  deliver({ op: 'play', clip: 'wave' });
  expect(stage.playClip).toHaveBeenCalledWith('wave');
  cleanup();
  expect(stop).toHaveBeenCalled();
});

it('a page without the hook (an older engine, the preview) subscribes to nothing', () => {
  useStudioOps({ playClip: vi.fn() }, vi.fn());
  expect(() => (h.effects[0]!() as (() => void) | undefined)?.()).not.toThrow();
});
