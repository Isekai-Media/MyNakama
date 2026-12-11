/** The studio's view of its OBS preview: the frame's zoom, which wheel drives what, and the camera gestures as moves. */
import { describe, expect, it } from 'vitest';
import {
  FRAME_ZOOM,
  clampZoom,
  dollyMove,
  dragMode,
  frameKey,
  measuredRoom,
  onScreen,
  mergeMoves,
  orbitMove,
  panMove,
  stepZoom,
  wheelPixels,
  wheelZone,
  wheelZoom,
  zoomPercent,
} from './previewView.ts';

describe('the frame zoom', () => {
  it('is clamped to its range, and a broken value is the fit', () => {
    expect(clampZoom(10)).toBe(FRAME_ZOOM.max);
    expect(clampZoom(0.01)).toBe(FRAME_ZOOM.min);
    expect(clampZoom(Number.NaN)).toBe(FRAME_ZOOM.fit);
    expect(clampZoom(1.5)).toBe(1.5);
  });

  it('the buttons step by one factor each way and land back on the fit exactly', () => {
    const inOnce = stepZoom(FRAME_ZOOM.fit, 1);
    expect(inOnce).toBeCloseTo(FRAME_ZOOM.step);
    expect(stepZoom(inOnce, -1)).toBe(FRAME_ZOOM.fit);
    expect(stepZoom(FRAME_ZOOM.fit, -1)).toBeCloseTo(1 / FRAME_ZOOM.step);
    expect(stepZoom(FRAME_ZOOM.max, 1)).toBe(FRAME_ZOOM.max);
    expect(stepZoom(FRAME_ZOOM.min, -1)).toBe(FRAME_ZOOM.min);
  });

  it('the wheel zooms smoothly: up is in, down is out, and a pinch moves further per pixel', () => {
    expect(wheelZoom(1, -100, false)).toBeGreaterThan(1);
    expect(wheelZoom(1, 100, false)).toBeLessThan(1);
    expect(wheelZoom(1, -10, true)).toBeGreaterThan(wheelZoom(1, -10, false));
    expect(wheelZoom(FRAME_ZOOM.max, -1000, false)).toBe(FRAME_ZOOM.max);
    expect(wheelZoom(1, 0, false)).toBe(1);
  });

  it('wheel lines and pages become pixels', () => {
    expect(wheelPixels(3, 0)).toBe(3);
    expect(wheelPixels(3, 1)).toBe(48);
    expect(wheelPixels(1, 2)).toBe(800);
    expect(wheelPixels(Number.NaN, 0)).toBe(0);
  });

  it('reads as a whole percent', () => {
    expect(zoomPercent(1)).toBe('100%');
    expect(zoomPercent(1.25)).toBe('125%');
    expect(zoomPercent(0.333)).toBe('33%');
  });
});

describe('the two wheel zones', () => {
  const canvas = { left: 100, top: 50, right: 500, bottom: 275 };

  it('inside the canvas the wheel drives the camera; outside it, the frame', () => {
    expect(wheelZone({ x: 300, y: 100 }, canvas, true)).toBe('camera');
    expect(wheelZone({ x: 100, y: 50 }, canvas, true)).toBe('camera');
    expect(wheelZone({ x: 99, y: 100 }, canvas, true)).toBe('frame');
    expect(wheelZone({ x: 300, y: 276 }, canvas, true)).toBe('frame');
  });

  it('a preview without the camera hook leaves the whole frame to the frame zoom', () => {
    expect(wheelZone({ x: 300, y: 100 }, canvas, false)).toBe('frame');
    expect(wheelZone({ x: 300, y: 100 }, null, true)).toBe('frame');
  });
});

describe('the keys', () => {
  const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => frameKey({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods });

  it('plus and minus zoom the frame, and 0 fits it', () => {
    expect(key('+')).toBe('in');
    expect(key('=')).toBe('in');
    expect(key('-')).toBe('out');
    expect(key('_')).toBe('out');
    expect(key('0')).toBe('fit');
  });

  it('leaves Ctrl, Cmd and Alt combinations and other keys alone (the window zoom stays the system one)', () => {
    expect(key('+', { ctrlKey: true })).toBeNull();
    expect(key('-', { metaKey: true })).toBeNull();
    expect(key('0', { altKey: true })).toBeNull();
    expect(key('a')).toBeNull();
  });
});

describe('the camera gestures', () => {
  it('left drags orbit, right and middle drags pan, anything else is no drag', () => {
    expect(dragMode(0)).toBe('orbit');
    expect(dragMode(2)).toBe('pan');
    expect(dragMode(1)).toBe('pan');
    expect(dragMode(3)).toBeNull();
  });

  it('an orbit turns by the renderer\'s own rate, and a quarter of it with the fine modifier', () => {
    const coarse = orbitMove(10, -20, false);
    expect(coarse.orbit?.[0]).toBeCloseTo(-0.1);
    expect(coarse.orbit?.[1]).toBeCloseTo(0.2);
    const fine = orbitMove(10, -20, true);
    expect(fine.orbit?.[0]).toBeCloseTo(-0.025);
    expect(fine.orbit?.[1]).toBeCloseTo(0.05);
  });

  it('a pan is in the stage\'s own pixels, so the scene follows the cursor at any frame zoom', () => {
    expect(panMove(30, -15, 0.5)).toEqual({ pan: [60, -30] });
    expect(panMove(30, -15, 0)).toEqual({});
  });

  it('a dolly is a distance factor: the wheel down moves away, up moves in, a pinch further per pixel', () => {
    expect(dollyMove(100, false).dolly).toBeGreaterThan(1);
    expect(dollyMove(-100, false).dolly).toBeLessThan(1);
    expect(dollyMove(-10, true).dolly).toBeLessThan(dollyMove(-10, false).dolly!);
    expect(dollyMove(0, false)).toEqual({});
  });

  it('moves gathered between frames merge into one: orbits and pans add, dollies multiply', () => {
    const merged = mergeMoves(mergeMoves({}, { orbit: [0.1, 0.2], dolly: 2 }), { orbit: [0.1, -0.1], pan: [5, 5], dolly: 0.25 });
    expect(merged.orbit?.[0]).toBeCloseTo(0.2);
    expect(merged.orbit?.[1]).toBeCloseTo(0.1);
    expect(merged.pan).toEqual([5, 5]);
    expect(merged.dolly).toBeCloseTo(0.5);
    expect(mergeMoves({}, {})).toEqual({});
  });
});

describe('the room the preview measures', () => {
  it('a real size is taken; a box collapsed to nothing (the studio hidden behind another section) keeps the last one', () => {
    const last = { width: 1200, height: 700 };
    expect(measuredRoom(last, { width: 900, height: 500 })).toEqual({ width: 900, height: 500 });
    expect(measuredRoom(last, { width: 0, height: 0 })).toBe(last);
    expect(measuredRoom(last, { width: 0, height: 500 })).toBe(last);
    expect(measuredRoom({ width: 0, height: 0 }, { width: 0, height: 0 })).toEqual({ width: 0, height: 0 });
  });
});

describe('the frame keys only while the studio shows', () => {
  it('an element with a box on screen takes the keys; one hidden behind another section (display: none) or absent does not', () => {
    expect(onScreen({ getClientRects: () => ({ length: 1 }) })).toBe(true);
    expect(onScreen({ getClientRects: () => ({ length: 0 }) })).toBe(false);
    expect(onScreen(null)).toBe(false);
  });
});
