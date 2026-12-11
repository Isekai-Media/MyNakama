import { describe, expect, it } from 'vitest';
import type { ObsSceneSnapshot, ObsSceneSource } from '@nakama/contracts/obs';
import { NOT_CONNECTED, NOT_READ, overlayPlace, regionWords } from './overlayPlace.ts';

const CANVAS = { w: 1920, h: 1080 };
function snapshot(sources: ObsSceneSource[] | undefined, state: ObsSceneSnapshot['state'] = 'connected'): ObsSceneSnapshot {
  return {
    revision: 1, state, scene: 'Gaming', scenes: ['Gaming'], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {},
    ...(sources ? { sources: { scene: 'Gaming', canvas: CANVAS, sources } } : {}),
  };
}
const source = (over: Partial<ObsSceneSource>): ObsSceneSource => ({ id: 1, name: 'Stream chat', rect: { x: 40, y: 620, w: 560, h: 420 }, visible: true, ...over });

describe('where an overlay sits, read live from OBS and never saved', () => {
  it('names the scene, the region and the size of each copy on the live scene', () => {
    expect(overlayPlace(snapshot([source({ overlay: 'chat' })]), 'chat')).toEqual({ text: 'On Gaming: bottom left, 560 × 420.', found: true });
    const two = snapshot([source({ overlay: 'chat' }), source({ id: 2, overlay: 'chat', rect: { x: 1500, y: 20, w: 400, h: 300 }, visible: false })]);
    expect(overlayPlace(two, 'chat').text).toBe('On Gaming: bottom left, 560 × 420; top right, 400 × 300 (hidden).');
  });

  it('says hidden when every copy has its eye off in OBS', () => {
    expect(overlayPlace(snapshot([source({ overlay: 'chat', visible: false })]), 'chat')).toEqual({ text: 'On Gaming, hidden in OBS.', found: true });
  });

  it('says plainly when the source is not on the live scene and points at the Copy button, never a stale place', () => {
    // The desk added by mistake, and another overlay, are not this one; a source inside a group is not in the read.
    const place = overlayPlace(snapshot([source({}), source({ id: 2, overlay: 'companion' })]), 'chat');
    expect(place.found).toBe(false);
    expect(place.text).toBe('Not on your live scene (Gaming). Copy its link and add it in OBS as a Browser source.');
    expect(place.text).not.toMatch(/×|left|right/);
  });

  it('tells OBS off apart from a scene not read yet', () => {
    expect(overlayPlace(null, 'chat')).toEqual({ text: NOT_CONNECTED, found: false });
    expect(overlayPlace(snapshot([source({ overlay: 'chat' })], 'unknown'), 'chat')).toEqual({ text: NOT_CONNECTED, found: false });
    expect(overlayPlace(snapshot(undefined), 'chat')).toEqual({ text: NOT_READ, found: false });
  });

  it('reads the region of a box from its centre, in thirds of the canvas', () => {
    const at = (x: number, y: number) => regionWords({ x, y, w: 0, h: 0 }, CANVAS);
    expect([at(100, 100), at(960, 100), at(1800, 100)]).toEqual(['top left', 'top', 'top right']);
    expect([at(100, 540), at(960, 540), at(1800, 540)]).toEqual(['left', 'the middle', 'right']);
    expect([at(100, 1000), at(960, 1000), at(1800, 1000)]).toEqual(['bottom left', 'bottom', 'bottom right']);
    expect(regionWords({ x: 0, y: 0, w: 10, h: 10 }, { w: 0, h: 0 })).toBe('the middle');
  });
});
