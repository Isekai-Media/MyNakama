// The places of the picture (v2Picture.ts), pure: the spot's inverse, the zones off the contract's list, the face cam's
// live box, the air box a v2 frame works out, and a spot clamped and bent. The lane reads `at` on a place only.
import { describe, expect, it } from 'vitest';
import { FACECAM_ZONE, NO_MOVE_ZONES, type NoMoveZone } from '@nakama/contracts/places';
import { stageFrame } from '../space/frame.ts';
import { airBox, airPlace, facecamPicture, placeSpot, pointAt, regionAt, sameBox, spotOf, zoneAt, zoneThings } from './v2Picture.ts';
import { parseMoveRequest } from '../moves/moveLane.ts';
import { ACROSS } from '../space/screenRegion.ts';

const BODY = { standingHeight: 0.68, feetY: 0, groundRadius: 0.5, standRadius: 0.5, length: 1, air: null };
const F = stageFrame({ sizePx: { widthPx: 1920, heightPx: 1080 }, companionHeightPx: 240, groundLinePx: 54, ceilingPx: 0, fovDeg: 28, depth: [-0.3, 0.3], minAltitude: 0, body: BODY });
const PIC = F.sizePx;
const B = { r: 0.5, h: 0.68, rAir: 0.85 };
const CAM = { x0: 1408, x1: 1888, y0: 778, y1: 1048 };

describe('v2Picture: the places of the picture', () => {
  it('a spot and its point are each other\'s inverse; the middle third is spelled centre', () => {
    const p = pointAt(F, { across: 0.3, up: 0.6 }, 0.1), s = spotOf(F, p);
    expect(s.across).toBeCloseTo(0.3, 6);
    expect(s.up).toBeCloseTo(0.6, 6);
    expect(ACROSS).toEqual(['left', 'centre', 'right']);
  });

  it('the zones come off the contract\'s list: the face cam follows its live box; a drawn box and circle join with no rework', () => {
    expect(NO_MOVE_ZONES).toEqual([FACECAM_ZONE]);
    expect(zoneThings(CAM, PIC)).toEqual([{ name: 'facecam', mark: 'perch', rect: CAM, zone: true }]);
    expect(zoneThings(null, PIC)).toEqual([]); // no box on this picture: no zone
    const drawn: NoMoveZone[] = [...NO_MOVE_ZONES, { id: 'logo', from: 'drawn', area: { shape: 'box', x: 0, y: 0.5, w: 0.25, h: 0.5 } }, { id: 'ring', from: 'drawn', area: { shape: 'circle', across: 0.5, up: 0.5, r: 0.05 } }];
    const z = zoneThings(CAM, PIC, drawn);
    expect(z.map((t) => [t.name, t.mark])).toEqual([['facecam', 'perch'], ['logo', 'obstacle'], ['ring', 'obstacle']]);
    expect(z[1]!.rect).toEqual({ x0: 0, x1: 480, y0: 0, y1: 540 }); // up from the bottom: the top-left quarter
    expect(z[2]!.rect).toEqual({ x0: 864, x1: 1056, y0: 444, y1: 636 });
  });

  it('the face cam\'s live box: the streamer\'s rectangle when told, else the world\'s default box, on this picture', () => {
    const world = { obstacles: [{ id: 'facecam', kind: 'box', adjustable: 'facecamRect', center: [0, 0, 0], size: [1, 1, 1], screen: { canvasPx: [1920, 1080], rectPx: { x: [1408, 1888], y: [778, 1048] } } }] } as never;
    expect(facecamPicture(null, world, PIC)).toEqual(CAM);
    expect(facecamPicture({ rect: null, canvasPx: { w: 3840, h: 2160 } }, world, { widthPx: 960, heightPx: 540 })).toEqual({ x0: 704, x1: 944, y0: 389, y1: 524 });
    expect(facecamPicture({ rect: { x: 0, y: 0, w: 192, h: 108 }, canvasPx: { w: 1920, h: 1080 } }, world, PIC)).toEqual({ x0: 0, x1: 192, y0: 0, y1: 108 });
    expect(facecamPicture(null, null, PIC)).toBeNull();
    expect(sameBox(CAM, { x0: 1400, x1: 1880, y0: 780, y1: 1040 })).toBe(true);
    expect(sameBox(CAM, { x0: 0, x1: 100, y0: 0, y1: 100 })).toBe(false);
  });

  it('a v2 frame has no flight bounds: the air box is worked out from the picture, and each air place is where its words say', () => {
    expect(F.flight).toBeNull();
    const box = airBox(F, 0, B)!;
    expect(box.y[0]).toBe(0);
    expect(box.y[1]).toBeGreaterThan(1);
    for (const [name, words] of [['top_left', 'in view, top left'], ['top', 'in view, top centre'], ['top_right', 'in view, top right']] as const) {
      const t = airPlace(F, name, B, 0, true, []);
      if (!t.ok) throw new Error(t.reason);
      expect(regionAt(F, t.at, B).words, name).toBe(words);
    }
    expect(airPlace(F, 'top', B, 0, false, [])).toEqual({ ok: false, reason: 'this body does not fly' });
    const short = stageFrame({ sizePx: { widthPx: 1920, heightPx: 300 }, companionHeightPx: 240, groundLinePx: 15, ceilingPx: 0, fovDeg: 28, depth: [-0.3, 0.3], minAltitude: 0, body: BODY });
    const t = airPlace(short, 'top_right', B, 0, true, []);
    expect(t.ok).toBe(false); // a picture too short for "top" is refused with why, never faked
  });

  it('a spot is clamped into the air box, bent out of a zone, and refused only when nothing holds it', () => {
    const zones = zoneThings(CAM, PIC), walk = { x: F.walk!.x, z: 0 };
    const free = placeSpot(F, { across: 0.5, up: 0.5 }, B, 0, true, walk, zones);
    expect(free).toMatchObject({ ok: true, bend: 'none', air: true });
    const corner = placeSpot(F, { across: 1, up: 1 }, B, 0, true, walk, zones);
    expect(corner).toMatchObject({ ok: true, bend: 'clamped' });
    const inCam = placeSpot(F, { across: 0.85, up: 0.15 }, B, 0, true, walk, zones);
    expect(inCam).toMatchObject({ ok: true, bend: 'around_zone' });
    if (inCam.ok) expect(zoneAt(F, inCam.at, B, zones)).toBeNull();
    expect(placeSpot(F, { across: 0.5, up: 0.5 }, B, 0, false, null, zones)).toEqual({ ok: false });
    const walker = placeSpot(F, { across: 0.5, up: 0.9 }, B, 0, false, walk, zones);
    expect(walker).toMatchObject({ ok: true, air: false, bend: 'clamped' });
  });

  it('the lane reads at on a place only, as a spot of the picture; anything else is malformed', () => {
    expect(parseMoveRequest({ cmd: 'move', place: 'spot', at: { across: 0.5, up: 0.25 } })).toEqual({ ok: true, field: 'place', name: 'spot', stay: false, at: { across: 0.5, up: 0.25 } });
    expect(parseMoveRequest({ cmd: 'move', place: 'spot', at: { across: 1.5, up: 0 } })).toMatchObject({ ok: false, reason: 'malformed' });
    expect(parseMoveRequest({ cmd: 'move', action: 'patrol', at: { across: 0.5, up: 0.5 } })).toMatchObject({ ok: false, reason: 'malformed' });
    expect(parseMoveRequest({ cmd: 'move', place: 'top_right' })).toEqual({ ok: true, field: 'place', name: 'top_right', stay: false });
  });
});
