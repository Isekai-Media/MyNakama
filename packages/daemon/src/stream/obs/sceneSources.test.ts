import { describe, expect, it } from 'vitest';
import { MAX_SCENE_SOURCES } from '@nakama/contracts/obs';
import { itemRect, sceneSourcesFrom } from './sceneSources.js';

/** One obs-websocket 5 sceneItemTransform, top-left aligned at the origin, unscaled, uncropped, no bounds. */
const t = (over: Record<string, unknown> = {}) => ({
  positionX: 0, positionY: 0, rotation: 0, scaleX: 1, scaleY: 1, alignment: 5,
  boundsType: 'OBS_BOUNDS_NONE', boundsAlignment: 0, boundsWidth: 0, boundsHeight: 0,
  cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0, sourceWidth: 640, sourceHeight: 360, ...over,
});

describe('a source rectangle in OBS canvas pixels, after its transform', () => {
  it('position and scale', () => {
    expect(itemRect(t({ positionX: 100, positionY: 50, scaleX: 0.5, scaleY: 0.5 }))).toEqual({ x: 100, y: 50, w: 320, h: 180 });
  });
  it('crop on every side', () => {
    expect(itemRect(t({ cropLeft: 40, cropRight: 40, cropTop: 20, cropBottom: 20 }))).toEqual({ x: 0, y: 0, w: 560, h: 320 });
  });
  it('alignment: centre, and bottom-right', () => {
    expect(itemRect(t({ alignment: 0, positionX: 960, positionY: 540, sourceWidth: 200, sourceHeight: 100 }))).toEqual({ x: 860, y: 490, w: 200, h: 100 });
    expect(itemRect(t({ alignment: 10, positionX: 1920, positionY: 1080, sourceWidth: 400, sourceHeight: 300 }))).toEqual({ x: 1520, y: 780, w: 400, h: 300 });
  });
  it('a flip mirrors around the anchor', () => {
    expect(itemRect(t({ positionX: 500, scaleX: -1, sourceWidth: 200, sourceHeight: 100 }))).toEqual({ x: 300, y: 0, w: 200, h: 100 });
  });
  it('a rotation is the rotated item\'s outer rectangle', () => {
    expect(itemRect(t({ positionX: 500, positionY: 500, rotation: 90, sourceWidth: 200, sourceHeight: 100 }))).toEqual({ x: 400, y: 500, w: 100, h: 200 });
  });
  it('bounds: stretch fills the box', () => {
    expect(itemRect(t({ positionX: 10, positionY: 10, boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: 300, boundsHeight: 200 }))).toEqual({ x: 10, y: 10, w: 300, h: 200 });
  });
  it('bounds: scale inner sits inside the box by the bounds alignment', () => {
    const inner = { boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 400, boundsHeight: 400, sourceWidth: 800, sourceHeight: 400 };
    expect(itemRect(t({ ...inner, boundsAlignment: 0 }))).toEqual({ x: 0, y: 100, w: 400, h: 200 });
    expect(itemRect(t({ ...inner, boundsAlignment: 8 }))).toEqual({ x: 0, y: 200, w: 400, h: 200 });
  });
  it('bounds: scale to width, to height, max only', () => {
    expect(itemRect(t({ boundsType: 'OBS_BOUNDS_SCALE_TO_WIDTH', boundsWidth: 320, boundsHeight: 500, boundsAlignment: 5 }))).toEqual({ x: 0, y: 0, w: 320, h: 180 });
    expect(itemRect(t({ boundsType: 'OBS_BOUNDS_SCALE_TO_HEIGHT', boundsWidth: 100, boundsHeight: 720, boundsAlignment: 5 }))).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
    expect(itemRect(t({ boundsType: 'OBS_BOUNDS_MAX_ONLY', boundsWidth: 1000, boundsHeight: 1000, boundsAlignment: 5 }))).toEqual({ x: 0, y: 0, w: 640, h: 360 });
  });
  it('bounds: scale outer overflows the box unless it is cropped to it', () => {
    const outer = { boundsType: 'OBS_BOUNDS_SCALE_OUTER', boundsWidth: 400, boundsHeight: 400, sourceWidth: 800, sourceHeight: 400, boundsAlignment: 0 };
    expect(itemRect(t(outer))).toEqual({ x: -200, y: 0, w: 800, h: 400 });
    expect(itemRect(t({ ...outer, cropToBounds: true }))).toEqual({ x: 0, y: 0, w: 400, h: 400 });
  });
  // OBS fits the bounds from the cropped size times the item's existing scale
  // (libobs/obs-scene.c calculate_bounds_data), so a non-uniform scale changes the fitted aspect.
  it('finding 6, the reviewer\'s case: bounds fit the scaled size, not the raw source', () => {
    const base = { sourceWidth: 800, sourceHeight: 400, scaleX: 0.5, scaleY: 1, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 400, boundsHeight: 400, boundsAlignment: 0, alignment: 5 };
    expect(itemRect(t(base))).toEqual({ x: 0, y: 0, w: 400, h: 400 });
    expect(itemRect(t({ ...base, scaleX: -0.5 }))).toEqual({ x: 0, y: 0, w: 400, h: 400 }); // a flip stays in its box
  });
  it('finding 6: a non-uniform scale under each bounds type', () => {
    // 800 × 400 at scale 0.5 × 1 is a 400 × 400 square before the fit; the fit multiplies both axes alike.
    const sq = (boundsType: string, boundsWidth: number, boundsHeight: number) => itemRect(t({ sourceWidth: 800, sourceHeight: 400, scaleX: 0.5, scaleY: 1, boundsType, boundsWidth, boundsHeight, boundsAlignment: 5 }));
    expect(sq('OBS_BOUNDS_SCALE_INNER', 400, 200)).toEqual({ x: 0, y: 0, w: 200, h: 200 });
    expect(sq('OBS_BOUNDS_SCALE_OUTER', 400, 200)).toEqual({ x: 0, y: 0, w: 400, h: 400 });
    expect(sq('OBS_BOUNDS_SCALE_TO_WIDTH', 300, 500)).toEqual({ x: 0, y: 0, w: 300, h: 300 });
    expect(sq('OBS_BOUNDS_SCALE_TO_HEIGHT', 500, 100)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(sq('OBS_BOUNDS_STRETCH', 300, 200)).toEqual({ x: 0, y: 0, w: 300, h: 200 }); // stretch ignores the old scale
  });
  it('finding 6: max only keeps the existing scale under the bound and scales inner over it', () => {
    const mo = (scaleX: number, scaleY: number, b: number) => itemRect(t({ sourceWidth: 800, sourceHeight: 400, scaleX, scaleY, boundsType: 'OBS_BOUNDS_MAX_ONLY', boundsWidth: b, boundsHeight: b, boundsAlignment: 5 }));
    expect(mo(0.5, 1, 1000)).toEqual({ x: 0, y: 0, w: 400, h: 400 });
    expect(mo(0.25, 0.25, 1000)).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(mo(0.5, 1, 300)).toEqual({ x: 0, y: 0, w: 300, h: 300 });
    expect(mo(1, 1, 400)).toEqual({ x: 0, y: 0, w: 400, h: 200 });
  });
  it('no area, or a transform that is not one, is no rectangle', () => {
    expect(itemRect(t({ sourceWidth: 0, sourceHeight: 0 }))).toBeNull();
    expect(itemRect(t({ cropLeft: 400, cropRight: 400 }))).toBeNull();
    expect(itemRect(t({ positionX: 'left' }))).toBeNull();
    expect(itemRect(null)).toBeNull();
  });
});

describe('a scene\'s list from GetVideoSettings and GetSceneItemList', () => {
  const item = (id: number, name: unknown, over: Record<string, unknown> = {}) => ({ sceneItemId: id, sourceName: name, sceneItemEnabled: true, isGroup: false, sceneItemTransform: t(), ...over });
  it('lists each source with its id, name, rectangle and visibility, in OBS order', () => {
    const list = sceneSourcesFrom('Gaming', { baseWidth: 1920, baseHeight: 1080 }, [
      item(3, 'Face cam', { sceneItemTransform: t({ positionX: 1500, positionY: 700, scaleX: 0.5, scaleY: 0.5 }) }),
      item(7, 'Alerts <b>', { sceneItemEnabled: false }),
    ]);
    expect(list).toEqual({ scene: 'Gaming', canvas: { w: 1920, h: 1080 }, sources: [
      { id: 3, name: 'Face cam', rect: { x: 1500, y: 700, w: 320, h: 180 }, visible: true },
      { id: 7, name: 'Alerts <b>', rect: { x: 0, y: 0, w: 640, h: 360 }, visible: false },
    ] });
  });
  it('a group or a nested scene is one source, its own outer rectangle', () => {
    const list = sceneSourcesFrom('Gaming', { baseWidth: 1920, baseHeight: 1080 }, [item(1, 'Cam group', { isGroup: true, sceneItemTransform: t({ sourceWidth: 900, sourceHeight: 500 }) })]);
    expect(list?.sources).toEqual([{ id: 1, name: 'Cam group', rect: { x: 0, y: 0, w: 900, h: 500 }, visible: true }]);
  });
  it('leaves out a source with no area (an audio input), a bad name or id, and caps the list', () => {
    const list = sceneSourcesFrom('S', { baseWidth: 1280, baseHeight: 720 }, [
      item(1, 'Mic', { sceneItemTransform: t({ sourceWidth: 0, sourceHeight: 0 }) }),
      item(2, ''), item(3, 'x'.repeat(513)), item(4, 42), item(1.5, 'Half'), null, 'junk',
      ...Array.from({ length: MAX_SCENE_SOURCES + 5 }, (_, i) => item(100 + i, `S${i}`)),
    ]);
    expect(list?.sources).toHaveLength(MAX_SCENE_SOURCES);
    expect(list?.sources[0]!.name).toBe('S0');
  });
  it('no canvas size, or no item list, is no answer', () => {
    expect(sceneSourcesFrom('S', { baseWidth: 0, baseHeight: 720 }, [])).toBeNull();
    expect(sceneSourcesFrom('S', {}, [])).toBeNull();
    expect(sceneSourcesFrom('S', { baseWidth: 1280, baseHeight: 720 }, undefined)).toBeNull();
  });
});
