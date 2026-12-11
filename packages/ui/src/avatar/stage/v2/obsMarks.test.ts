// The marked OBS sources as the stage frame sees them (obsMarks.ts, v2Marks.ts), pure: the mapping from the OBS canvas
// on to the picture, the respelled names, and the solids' spans, stretches, heights and routes on a real v2 frame.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MAX_MARKS_PER_SCENE, type StageMarkedSources } from '@nakama/contracts/settings';
import { MOVE_NAME } from '@nakama/contracts/body';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { v2Layout } from './v2Frame.ts';
import { project } from '../space/frame.ts';
import { clearHeight, freeSegments, merge, readMarks, respellSource, topAt, xBlock, yOverlaps } from './obsMarks.ts';
import { LAND_EDGE_INSET_M, MarkedFloor, marksBody } from './v2Marks.ts';

const WORLD = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_facecam/scene.json', import.meta.url), 'utf8'));
const DRAGON = { unit: 'metre' as const, height: 0.68, length: 1, width: 0.98 };
/** The overlay's picture at 1440p, the streamer's OBS canvas at 1080p (each rect is mapped by the canvas it came with). */
const PICTURE = { widthPx: 2560, heightPx: 1440 };
/** The streamer's size setting at 0.75: room for a box and the face cam on one floor (a solid keeps a body length clear). */
const SIZE = 0.75;
const frame = () => v2Layout(obsPresenter(WORLD), PICTURE, DRAGON, 240, SIZE).frame;
const FACE_CAM = { name: 'Face Cam', mark: 'perch' as const, rect: { x: 1408, y: 778, w: 480, h: 270 } };
const BOX = { name: 'Alert Box!', mark: 'obstacle' as const, rect: { x: 560, y: 900, w: 160, h: 160 } };
const marks = (m: StageMarkedSources['marked'], canvas = { w: 1920, h: 1080 }): StageMarkedSources => ({ scene: 'Gaming', canvas, marked: m });

describe('the OBS canvas on the picture, and the names', () => {
  it('a source name becomes a move name, never one already taken', () => {
    expect(respellSource('Face Cam', new Set())).toBe('face_cam');
    expect(respellSource('  ALERT box!! ', new Set())).toBe('alert_box');
    expect(respellSource('4K Cam', new Set())).toBe('source_4k_cam');
    expect(respellSource('🎥', new Set())).toBe('source');
    expect(respellSource('Left', new Set(['left']))).toBe('left_2');
    expect(respellSource('Left', new Set(['left', 'left_2']))).toBe('left_3');
    const long = respellSource('x'.repeat(200), new Set());
    expect(MOVE_NAME.test(long)).toBe(true);
  });

  it('each rect is mapped by the canvas it came with; an empty list or a canvas of no size is nothing', () => {
    const big = readMarks(marks([FACE_CAM], { w: 3840, h: 2160 }), { widthPx: 1920, heightPx: 1080 }, new Set());
    expect(big).toEqual([{ name: 'face_cam', mark: 'perch', rect: { x0: 704, x1: 944, y0: 389, y1: 524 } }]);
    expect(readMarks(marks([]), { widthPx: 1920, heightPx: 1080 }, new Set())).toEqual([]);
    expect(readMarks(marks([FACE_CAM], { w: 0, h: 0 }), { widthPx: 1920, heightPx: 1080 }, new Set())).toEqual([]);
  });

  it('fix round 1, finding 8: every accepted mark is honoured (65 marks: all 65), up to the settings\' own cap per scene', () => {
    const many = (n: number) => marks(Array.from({ length: n }, (_, i) => ({ name: `Box ${i}`, mark: 'obstacle' as const, rect: { x: i, y: 900, w: 1, h: 10 } })));
    const pic = { widthPx: 1920, heightPx: 1080 };
    const got = readMarks(many(65), pic, new Set());
    expect(got).toHaveLength(65);
    expect(got.at(-1)!.name).toBe('box_64'); // the 65th is a solid like the first
    expect(readMarks(many(MAX_MARKS_PER_SCENE), pic, new Set())).toHaveLength(MAX_MARKS_PER_SCENE);
    expect(readMarks(many(MAX_MARKS_PER_SCENE + 1), pic, new Set())).toHaveLength(MAX_MARKS_PER_SCENE); // past what the settings keep
    expect(readMarks(null, { widthPx: 1920, heightPx: 1080 }, new Set())).toEqual([]);
    const bad = { name: 'x', mark: 'obstacle' as const, rect: { x: Number.NaN, y: 0, w: 10, h: 10 } };
    expect(readMarks(marks([bad, { ...BOX, mark: 'wall' as never }, FACE_CAM]), { widthPx: 1920, heightPx: 1080 }, new Set()).map((t) => t.name)).toEqual(['face_cam']);
  });
});

describe('the solids on a real v2 frame (the D3 dragon on the face-cam stage, a 1440p picture)', () => {
  const f = frame(), body = marksBody(DRAGON, 1, 0.5, true);
  const [box, cam] = readMarks(marks([BOX, FACE_CAM]), f.sizePx, new Set());
  const band = f.walk!.z;

  it('a body standing just outside a solid\'s span is drawn clear of it at every depth of the band; just inside, it overlaps', () => {
    const s = xBlock(f, box!.rect, band, body.r);
    for (const z of [band[0], band[1]]) {
      const pxRight = (x: number) => Math.max(project(f, { x: x + body.r, y: 0, z: z - body.r }).x, project(f, { x: x + body.r, y: 0, z: z + body.r }).x);
      const pxLeft = (x: number) => Math.min(project(f, { x: x - body.r, y: 0, z: z - body.r }).x, project(f, { x: x - body.r, y: 0, z: z + body.r }).x);
      expect(pxRight(s[0] - 1e-3)).toBeLessThanOrEqual(box!.rect.x0 + 1e-6);
      expect(pxLeft(s[1] + 1e-3)).toBeGreaterThanOrEqual(box!.rect.x1 - 1e-6);
    }
    expect(yOverlaps(f, box!.rect, band, body.r, 0, body.h)).toBe(true); // it sits on the floor line
    expect(yOverlaps(f, box!.rect, band, body.r, clearHeight(f, box!.rect, band, body.r) + 1e-6, body.h)).toBe(false);
  });

  it('the floor falls into free stretches between the solids, and a route past one goes over its top', () => {
    const floor = new MarkedFloor(f, f.walk!, [box!, cam!], body);
    expect(floor.blocked.map((b) => b.name)).toEqual(['alert_box', 'face_cam']);
    expect(floor.segments.length).toBe(2);
    const [left, right] = floor.segments;
    expect(floor.between(left!.x[0], right!.x[1])).toBe('alert_box');
    expect(floor.route({ x: left!.x[0], z: band[0], y: 0 }, { x: left!.x[1], z: band[0], land: 0 })).toEqual({ kind: 'walk', x: left!.x[1], z: band[0] });
    const land = floor.landNear(right!.x[0]);
    expect(land).toBeGreaterThanOrEqual(right!.x[0]); // its spread wings clear the box too (here its floor clearance already does)
    const r = floor.route({ x: left!.x[0], z: band[0], y: 0 }, { x: land, z: band[0], land: 0 });
    expect(r.kind === 'refused' ? r.reason : r.kind).toBe('fly');
    expect(r.kind === 'fly' && r.cruise).toBeGreaterThan(clearHeight(f, box!.rect, [band[0], band[0]], body.rAir));
    expect(new MarkedFloor(f, f.walk!, [box!], { ...body, flies: false }).route({ x: left!.x[0], z: band[0], y: 0 }, { x: right!.x[0], z: band[0], land: 0 }))
      .toEqual({ kind: 'refused', reason: 'the alert box is in the way, and it does not fly' });
  });

  it('a landing aimed past a stretch comes down an inset inside its end, never on a solid\'s exact edge; a narrow stretch, its middle', () => {
    const floor = new MarkedFloor(f, f.walk!, [box!, cam!], body);
    const [left, right] = floor.segments;
    expect(floor.landNear(right!.x[0] - 1e-3)).toBeCloseTo(right!.x[0] + LAND_EDGE_INSET_M, 9); // just short of the right stretch, inside the box's span
    expect(floor.landNear(left!.x[1] + 1e-3)).toBeCloseTo(left!.x[1] - LAND_EDGE_INSET_M, 9); // just past the left stretch, inside the box's span
    const mid = (right!.x[0] + right!.x[1]) / 2;
    expect(floor.landNear(mid)).toBe(mid); // a free point well inside stays itself
    const a = f.walk!.x[0], narrow = new MarkedFloor(f, { ...f.walk!, x: [a, a + LAND_EDGE_INSET_M] }, [], body);
    expect(narrow.landNear(a - 5)).toBeCloseTo(a + LAND_EDGE_INSET_M / 2, 9); // narrower than two insets: half each side, the middle
    expect(narrow.landNear(a + 5)).toBeCloseTo(a + LAND_EDGE_INSET_M / 2, 9);
  });

  it('a perch\'s top is a stand at its height, inside the walls, and the life on it keeps to the top', () => {
    const floor = new MarkedFloor(f, f.walk!, [cam!], body);
    const st = floor.perchStand(cam!, 0)!, top = topAt(f, cam!.rect, 0);
    expect(st.y).toBeCloseTo(top.y, 9);
    expect(project(f, { x: st.x, y: st.y, z: 0 }).y).toBeCloseTo(cam!.rect.y0, 6); // its feet on the top edge
    expect(st.x).toBeGreaterThanOrEqual(top.x[0]);
    expect(st.x).toBeLessThanOrEqual(Math.min(top.x[1], f.walk!.x[1]));
    expect(floor.perchUnder(st.x, 0, st.y)?.name).toBe('face_cam');
    expect(floor.perchUnder(st.x, 0, 0)).toBeNull();
    const region = floor.perchRegion(cam!, 0)!;
    expect(region.x).toEqual(st.run);
  });

  it('spans merge, and a stretch narrower than nothing is none', () => {
    expect(merge([[3, 4], [0, 1], [0.5, 2]])).toEqual([[0, 2], [3, 4]]);
    expect(freeSegments({ x: [-2, 2], z: [0, 0] }, [[-3, 3]])).toEqual([]);
    expect(freeSegments({ x: [-2, 2], z: [0, 0] }, [[-1, 1]]).map((s) => s.x)).toEqual([[-2, -1], [1, 2]]);
  });
});
