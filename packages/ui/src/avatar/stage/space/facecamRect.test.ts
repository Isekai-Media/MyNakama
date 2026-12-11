// The adjustable face-cam, the pure half (the engine slice; SCENE_MANIFEST.md § The adjustable face-cam;
// rulings W1-W3): the streamer's rectangle in canvas pixels becomes the world's adjustable box and its following top
// through the stage's frame. A synthetic companion at the world's own scale (240 px tall = 486.97 px/m on 1080p).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { stageFrame, type BodyMetrics } from './frame.ts';
import { adjustFacecam, adjustableFacecam, defaultFacecamRect, type FacecamRect } from './facecamRect.ts';
import { validateWorldForEngine, type WorldManifest } from '../../contracts/world.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const scene = (id = 'obs_stage_facecam'): WorldManifest => JSON.parse(readFileSync(new URL(`../../../../../../library/worlds/${id}/scene.json`, import.meta.url), 'utf8'));
const PX_PER_M = 486.97, HEIGHT_PX = 240;
const MPU = HEIGHT_PX / PX_PER_M; // one unit of standing height is the companion's 240 px
const BODY: BodyMetrics = { standingHeight: 1, feetY: 0, groundRadius: 0.5, length: 1.2, air: null };
const frameAt = (w: number, h: number) => stageFrame({ sizePx: { widthPx: w, heightPx: h }, companionHeightPx: HEIGHT_PX, groundLinePx: Math.round(0.05 * h), ceilingPx: 0, fovDeg: 28, depth: [-0.3 / MPU, 0.3 / MPU], minAltitude: 0, body: BODY, flat: true });
const C1080 = { w: 1920, h: 1080 };
const adjust = (rect: FacecamRect | null, canvasPx = C1080, frame = frameAt(1920, 1080), world = scene()) => {
  const r = adjustFacecam({ world, rect, canvasPx, frame, metresPerUnit: MPU, body: BODY });
  if (!r || !r.ok) throw new Error(r ? r.reason : 'no adjustable box');
  return r;
};
const parts = (w: WorldManifest) => {
  const box = w.obstacles!.find((o) => o.id === 'facecam')! as { center: number[]; size: number[] };
  const top = w.perches?.find((p) => p.id === 'facecam_top') ?? null;
  const spots = (w as WorldManifest & { spots: Array<{ id: string; pos: number[] }> }).spots;
  return { box, top, x: [box.center[0]! - box.size[0]! / 2, box.center[0]! + box.size[0]! / 2], y: [box.center[1]! - box.size[1]! / 2, box.center[1]! + box.size[1]! / 2], spots, spawn: w.spawn };
};
const ONE_PX_M = 1 / PX_PER_M;

describe('the face-cam rectangle becomes the box and its top (pure)', () => {
  it('the default rectangle (null) reproduces the authored box, top and what stands on it, each within one stage pixel', () => {
    const authored = parts(scene()), got = parts(adjust(null).world);
    for (const k of [0, 1] as const) {
      expect(Math.abs(got.x[k]! - authored.x[k]!)).toBeLessThan(ONE_PX_M);
      expect(Math.abs(got.y[k]! - authored.y[k]!)).toBeLessThan(ONE_PX_M);
    }
    expect(got.y[0]).toBeCloseTo(authored.y[0]!, 9); // W2: the bottom runs under the ground exactly as deep as the authored
    expect(got.top!.x[0]).toBeCloseTo(0.92, 3);
    expect(got.top!.x[1]).toBeCloseTo(1.906, 3);
    expect(Math.abs(got.top!.y - 0.51)).toBeLessThan(ONE_PX_M); // the rectangle's 778 px is the authored 0.51 m rounded to the pixel
    expect(got.top!.edges).toEqual(authored.top!.edges); // W1 on the default: left drop, right wall (32 px), front drop, back wall
    expect(got.top!.allows).toEqual(authored.top!.allows);
    const [nap, look] = got.spots;
    expect(nap!.pos[0]).toBeCloseTo(1.413, 3);
    expect(look!.pos[0]).toBeCloseTo(1.3, 3);
    expect(look!.pos[2]).toBeCloseTo(0.15, 9);
    expect(got.spawn.pos[0]).toBeCloseTo(1.413, 3);
    expect(nap!.pos[1]).toBe(got.top!.y);
    expect(validateWorldForEngine(adjust(null).world)).toEqual([]);
  });

  it('null on the streamer\'s 2560x1440 canvas is the default scaled (W3 rounds at the daemon): the same box as 1080p, on a 1440p stage', () => {
    const box = adjustableFacecam(scene())!;
    expect(defaultFacecamRect(box, { w: 2560, h: 1440 })).toEqual({ x: 1408 * 4 / 3, y: 778 * 4 / 3, w: 640, h: 360 });
    const a = parts(adjust(null, { w: 2560, h: 1440 }).world), b = parts(adjust({ x: 1877, y: 1037, w: 640, h: 360 }, { w: 2560, h: 1440 }).world);
    for (const k of [0, 1] as const) expect(Math.abs(a.x[k]! - b.x[k]!)).toBeLessThan(ONE_PX_M); // the daemon's rounded default is the same box
    // A 1440p canvas on a 1080p stage maps by its fractions: the same box as the 1080p default.
    const c = parts(adjust(null, { w: 2560, h: 1440 }, frameAt(1920, 1080)).world), d = parts(adjust(null).world);
    expect(c.x[0]).toBeCloseTo(d.x[0]!, 9);
    expect(c.top!.y).toBeCloseTo(d.top!.y, 9);
  });

  it('a moved rectangle moves the solid and the top; the spots and the spawn keep their fractions of the top', () => {
    const r = parts(adjust({ x: 200, y: 600, w: 480, h: 270 }).world);
    expect(r.x[0]).toBeCloseTo((200 - 960) / PX_PER_M, 9);
    expect(r.x[1]).toBeCloseTo((680 - 960) / PX_PER_M, 9);
    expect(r.top!.y).toBeCloseTo((1026 - 600) / PX_PER_M, 9);
    expect(r.top!.x[0]).toBeCloseTo(r.x[0]!, 12);
    expect(r.top!.x[1]).toBeCloseTo(r.x[1]!, 12);
    expect(r.y[1]).toBeCloseTo(r.top!.y, 12); // the top is the box's top face
    const w = r.x[1]! - r.x[0]!;
    expect((r.spots[0]!.pos[0]! - r.x[0]!) / w).toBeCloseTo(0.5, 2);
    expect((r.spots[1]!.pos[0]! - r.x[0]!) / w).toBeCloseTo(0.385, 2);
    expect(r.spots[1]!.pos[2]).toBeCloseTo(0.15, 9);
    expect(r.spawn.pos[0]).toBeCloseTo(r.spots[0]!.pos[0]!, 9);
    expect(r.spawn.pos[1]).toBe(r.top!.y);
    expect(validateWorldForEngine(adjust({ x: 200, y: 600, w: 480, h: 270 }).world)).toEqual([]);
    // A resize alone: the same left edge, a wider box.
    const wide = parts(adjust({ x: 1408, y: 778, w: 500, h: 270 }).world);
    expect(wide.x[1]! - wide.x[0]!).toBeCloseTo(500 / PX_PER_M, 9);
  });

  it('W1: a side is a wall when its gap to the canvas edge is narrower than his footprint (288 px here), else open', () => {
    // The default: right gap 32 px, a wall; left gap 1408 px, open.
    expect(parts(adjust(null).world).top!.edges).toMatchObject({ xMin: 'drop', xMax: 'wall' });
    // Moved left against the edge (a 100 px gap): the left is a wall, the right open.
    expect(parts(adjust({ x: 100, y: 778, w: 480, h: 270 }).world).top!.edges).toMatchObject({ xMin: 'wall', xMax: 'drop' });
    // In the middle, both open; at the footprint exactly, open.
    expect(parts(adjust({ x: 700, y: 778, w: 480, h: 270 }).world).top!.edges).toMatchObject({ xMin: 'drop', xMax: 'drop' });
    expect(parts(adjust({ x: 288, y: 778, w: 480, h: 270 }).world).top!.edges.xMin).toBe('drop');
    expect(parts(adjust({ x: 287, y: 778, w: 480, h: 270 }).world).top!.edges.xMin).toBe('wall');
  });

  it('W2: a gap under the box shorter than his standing height (240 px) runs the box under the ground; a taller one floats', () => {
    const sink = -parts(scene()).y[0]!;
    // The default: its bottom (1048 px) is under the ground line (1026 px): under the ground, the authored depth.
    expect(parts(adjust(null).world).y[0]).toBeCloseTo(-sink, 12);
    // Raised to 100 px above the ground line: no crawlspace, it still runs under the ground.
    expect(parts(adjust({ x: 1408, y: 656, w: 480, h: 270 }).world).y[0]).toBeCloseTo(-sink, 12);
    // Raised 300 px: it floats on its own bottom face, 300 px up.
    const floating = parts(adjust({ x: 1408, y: 456, w: 480, h: 270 }).world);
    expect(floating.y[0]).toBeCloseTo(300 / PX_PER_M, 9);
    expect(floating.y[1]).toBeCloseTo(570 / PX_PER_M, 9);
  });

  it('a top with no headroom (a face cam in the top corner) is no perch: its spots go, the spawn comes down to the ground', () => {
    const r = adjust({ x: 1408, y: 20, w: 480, h: 270 });
    const p = parts(r.world);
    expect(p.top).toBeNull();
    expect(p.spots.map((s) => s.id)).toEqual([]);
    expect(p.spawn.pos[1]).toBe(0);
    // It floats (790 px of room under it): the spawn sleeps on the ground under it.
    expect(p.spawn.pos[0]).toBeGreaterThan(p.x[0]!);
    expect(p.spawn.pos[0]).toBeLessThan(p.x[1]!);
    expect(validateWorldForEngine(r.world)).toEqual([]);
    expect(r.note).toMatch(/no top 'facecam_top' \(no headroom/);
    // A full-height column at the right: no top, and the spawn is on the open ground beside it, never inside.
    const col = parts(adjust({ x: 1600, y: 0, w: 320, h: 1080 }).world);
    expect(col.top).toBeNull();
    expect(col.spawn.pos[0]).toBeLessThan(col.x[0]!);
  });

  it('a rectangle wholly in the ground strip is refused with the reason; a world with no adjustable box gives null', () => {
    const r = adjustFacecam({ world: scene(), rect: { x: 100, y: 1040, w: 300, h: 40 }, canvasPx: C1080, frame: frameAt(1920, 1080), metresPerUnit: MPU, body: BODY });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/ground strip/) });
    expect(adjustFacecam({ world: plainObsStage(), rect: { x: 0, y: 0, w: 100, h: 100 }, canvasPx: C1080, frame: frameAt(1920, 1080), metresPerUnit: MPU, body: BODY })).toBeNull();
  });

  it('never touches the world it was given', () => {
    const w = scene(), before = JSON.stringify(w);
    adjust({ x: 10, y: 10, w: 300, h: 300 }, C1080, frameAt(1920, 1080), w);
    expect(JSON.stringify(w)).toBe(before);
  });
});
