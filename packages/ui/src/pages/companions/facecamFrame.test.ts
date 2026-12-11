/** The face-cam frame's geometry in the studio: moved and resized in canvas pixels, kept inside the
 *  canvas and at least the minimum, snapping to the canvas edges; the world's default box from its own scene data. */
import { describe, expect, it } from 'vitest';
import { FRAME_SNAP_PX, dragFrame, facecamDefault, fitFrame, scaleFrame } from './facecamFrame.ts';
import { MIN_FACECAM_PX } from '../../lib/streamerSetup.ts';
import type { LibraryWorld } from '../../api/avatar.ts';

const canvas = { w: 1920, h: 1080 };
const start = { x: 1000, y: 500, w: 480, h: 270 };

describe('moving', () => {
  it('moves by the drag, inside the canvas', () => {
    expect(dragFrame(start, { kind: 'move' }, 100, -50, canvas)).toEqual({ x: 1100, y: 450, w: 480, h: 270 });
    expect(dragFrame(start, { kind: 'move' }, 5000, 5000, canvas)).toEqual({ x: 1440, y: 810, w: 480, h: 270 });
    expect(dragFrame(start, { kind: 'move' }, -5000, -5000, canvas)).toEqual({ x: 0, y: 0, w: 480, h: 270 });
  });

  it('snaps to a canvas edge it comes within the snap distance of', () => {
    const near = 1440 - start.x - (FRAME_SNAP_PX - 1);
    expect(dragFrame(start, { kind: 'move' }, near, 0, canvas).x).toBe(1440);
    expect(dragFrame(start, { kind: 'move' }, -(start.x - (FRAME_SNAP_PX - 1)), 0, canvas).x).toBe(0);
    expect(dragFrame(start, { kind: 'move' }, -(start.x - (FRAME_SNAP_PX + 5)), 0, canvas).x).toBe(FRAME_SNAP_PX + 5);
  });
});

describe('resizing by a corner', () => {
  it('the bottom-right corner grows the frame, the top-left stays', () => {
    expect(dragFrame(start, { kind: 'resize', corner: 'se' }, 40, 30, canvas)).toEqual({ x: 1000, y: 500, w: 520, h: 300 });
  });

  it('the top-left corner moves its own edges, the opposite corner stays', () => {
    expect(dragFrame(start, { kind: 'resize', corner: 'nw' }, -100, -100, canvas)).toEqual({ x: 900, y: 400, w: 580, h: 370 });
  });

  it('never smaller than the minimum, never past the canvas, and snaps an edge to the canvas', () => {
    const tiny = dragFrame(start, { kind: 'resize', corner: 'se' }, -1000, -1000, canvas);
    expect([tiny.w, tiny.h]).toEqual([MIN_FACECAM_PX, MIN_FACECAM_PX]);
    const nw = dragFrame(start, { kind: 'resize', corner: 'nw' }, 1000, 1000, canvas);
    expect([nw.x + nw.w, nw.y + nw.h, nw.w]).toEqual([1480, 770, MIN_FACECAM_PX]);
    expect(dragFrame(start, { kind: 'resize', corner: 'ne' }, 5000, 0, canvas)).toMatchObject({ x: 1000, w: 920 });
    expect(dragFrame(start, { kind: 'resize', corner: 'sw' }, 0, 1080 - 770 - (FRAME_SNAP_PX - 1), canvas)).toMatchObject({ y: 500, h: 580 });
  });
});

describe('fitting and scaling', () => {
  it('fits to whole pixels inside the canvas, at least the minimum', () => {
    expect(fitFrame({ x: 1877.33, y: 1037.33, w: 640, h: 360 }, { w: 2560, h: 1440 })).toEqual({ x: 1877, y: 1037, w: 640, h: 360 });
    expect(fitFrame({ x: 1900.6, y: -3, w: 20, h: 2000 }, canvas)).toEqual({ x: 1880, y: 0, w: 40, h: 1080 });
  });

  it('a stage size change carries the frame to the new canvas at the same place', () => {
    expect(scaleFrame({ x: 1408, y: 778, w: 480, h: 270 }, canvas, { w: 2560, h: 1440 })).toEqual({ x: 1877, y: 1037, w: 640, h: 360 });
  });
});

describe('the world default', () => {
  const facecamWorld = {
    id: 'obs_stage_facecam', name: 'Face cam', rel: '', sky: '', tier: '',
    meta: { obstacles: [{ id: 'facecam', kind: 'box', adjustable: 'facecamRect', min: [0, 0, 0], max: [1, 1, 1], screen: { canvasPx: [1920, 1080], rectPx: { x: [1408, 1888], y: [778, 1048] } } }] },
  } as unknown as LibraryWorld;

  it('the face-cam world’s own box, scaled to the canvas and rounded (W3)', () => {
    expect(facecamDefault(facecamWorld, canvas)).toEqual({ x: 1408, y: 778, w: 480, h: 270 });
    expect(facecamDefault(facecamWorld, { w: 2560, h: 1440 })).toEqual({ x: 1877, y: 1037, w: 640, h: 360 });
  });

  it('a world with no adjustable box has no frame', () => {
    expect(facecamDefault({ ...facecamWorld, meta: { obstacles: [] } } as unknown as LibraryWorld, canvas)).toBeNull();
    expect(facecamDefault(undefined, canvas)).toBeNull();
  });
});
