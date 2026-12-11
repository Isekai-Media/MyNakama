// The overlay is the world (2026-10-15): the companion's size is set once (stage pixels), and the walk and flight
// bounds are the visible frustum at its depth minus its own swept size, recomputed on every resize.
import { describe, it, expect } from 'vitest';
import { stageFrame, project, whereIs, type BodyMetrics, type FrameRequest } from './frame.ts';
import { roamX } from '../../companion/behaviour.ts';

// D3-like metrics, model units: 0.68 tall, 0.5 radius on the ground, hover pose at a 0.52 lift (0.3 to 1.25 above the anchor), wings 0.7 wide.
const BODY: BodyMetrics = { standingHeight: 0.68, feetY: 0, groundRadius: 0.5, air: { radius: 0.7, yMin: 0.3, yMax: 1.25, lift: 0.52 } };
const req = (w: number, h: number, over: Partial<FrameRequest> = {}): FrameRequest => ({
  sizePx: { widthPx: w, heightPx: h }, companionHeightPx: 240, groundLinePx: 0, ceilingPx: 0,
  fovDeg: 28, depth: [-0.25, 0.25], minAltitude: 0.3, body: BODY, ...over,
});
const SIZES: Array<[number, number]> = [[1280, 720], [1920, 1080], [1080, 1920], [2560, 1080]];

describe('stageFrame: the size is set once', () => {
  for (const [w, h] of SIZES) {
    it(`${w}x${h}: the companion stands companionHeightPx tall on the stage plane, its feet on the ground line`, () => {
      for (const groundLinePx of [Math.round(h * 0.1), Math.round(h * 0.2)]) {
        const f = stageFrame(req(w, h, { groundLinePx }));
        expect(f.groundLinePx).toBe(groundLinePx);
        const feet = project(f, { x: 0, y: BODY.feetY, z: 0 });
        const head = project(f, { x: 0, y: BODY.feetY + BODY.standingHeight, z: 0 });
        expect(feet.y - head.y).toBeCloseTo(240, 6);
        expect(h - feet.y).toBeCloseTo(groundLinePx, 6);
      }
    });
  }

  it('a bigger stage gives more room, never a bigger companion', () => {
    const a = stageFrame(req(1280, 720)), b = stageFrame(req(1920, 1080));
    expect(a.pxPerUnit).toBeCloseTo(b.pxPerUnit, 9);
    expect(b.visible.width / a.visible.width).toBeCloseTo(1.5, 9);
    expect(b.walk!.x[1]).toBeGreaterThan(a.walk!.x[1]);
  });
});

describe('stageFrame: bounds from the visible frustum minus the swept margin', () => {
  // The swept pose is a circle of radius r around a point in the ground plane (r bounds every vertex at every heading),
  // from its bottom to its top: every point of it, the side tangents included, is on screen.
  const onScreen = (f: ReturnType<typeof stageFrame>, w: number, h: number, x: number, z: number, r: number, y0: number, y1: number) => {
    const k = Math.tan((f.fovDeg * Math.PI) / 360) * (w / h), s = Math.sqrt(1 + k * k);
    const ring: Array<[number, number]> = [[r / s, (r * k) / s], [-r / s, (r * k) / s]];
    for (let i = 0; i < 72; i++) ring.push([r * Math.cos((i * Math.PI) / 36), r * Math.sin((i * Math.PI) / 36)]);
    for (const [dx, dz] of ring) for (const y of [y0, y1]) {
      const p = project(f, { x: x + dx, y, z: z + dz });
      expect(p.x).toBeGreaterThanOrEqual(-1e-6);
      expect(p.x).toBeLessThanOrEqual(w + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(-1e-6);
      expect(p.y).toBeLessThanOrEqual(h + 1e-6);
    }
  };
  for (const [w, h] of SIZES) {
    it(`${w}x${h}: a walk anywhere in bounds stays whole on screen`, () => {
      const f = stageFrame(req(w, h));
      const b = f.walk!;
      for (const z of b.z) for (const x of roamX(b, z)) onScreen(f, w, h, x, z, BODY.groundRadius, BODY.feetY, BODY.feetY + BODY.standingHeight);
    });
    it(`${w}x${h}: a flight anywhere in bounds stays whole on screen`, () => {
      const f = stageFrame(req(w, h));
      const fl = f.flight!;
      const air = BODY.air!;
      for (const x of fl.bounds.x) for (const z of fl.bounds.z) {
        for (const alt of fl.bounds.y) onScreen(f, w, h, x, z, air.radius, air.yMin - air.lift + alt, air.yMax - air.lift + alt);
      }
      expect(fl.bounds.y[0]).toBeGreaterThanOrEqual(0.3);
      expect(fl.bounds.y[0]).toBeLessThanOrEqual(air.lift);
      expect(fl.bounds.y[1]).toBeGreaterThanOrEqual(air.lift);
    });
  }

  it('the walk area reaches the frame: the margin is the body, no more', () => {
    const f = stageFrame(req(1280, 720)), r = BODY.groundRadius;
    const k = Math.tan((28 * Math.PI) / 360) * (1280 / 720), s = Math.sqrt(1 + k * k);
    for (const z of [0, f.walk!.z[1]]) { // from the stage plane to the near edge (farther back, the frame has more room)
      const edge = project(f, { x: roamX(f.walk!, z)[1] + r / s, y: 0, z: z + (r * k) / s }); // the circle's tangent point
      expect(edge.x).toBeCloseTo(1280, 6);
    }
  });

  it('a ground line too low for the nearest swept body is raised just enough, never lowered', () => {
    const f = stageFrame(req(1280, 720));
    expect(f.groundLinePx).toBeGreaterThan(0);
    // The nearest point of the body, at the near edge of the depth band, sits on the bottom edge.
    const nearest = project(f, { x: 0, y: 0, z: f.walk!.z[1] + BODY.groundRadius }).y;
    expect(nearest).toBeLessThanOrEqual(720 + 1e-6);
    expect(nearest).toBeGreaterThan(719); // whole pixels: at most one pixel of slack
    expect(f.walk!.z).toEqual([-0.25, 0.25]);
    // A ground line already high enough is kept as declared.
    expect(stageFrame(req(1280, 720, { groundLinePx: 150 })).groundLinePx).toBe(150);
  });

  it('a ceiling lowers the flight\'s top; no room to hover means no flight, with the reason', () => {
    const open = stageFrame(req(1280, 720)), capped = stageFrame(req(1280, 720, { ceilingPx: 60 }));
    expect(capped.flight!.bounds.y[1]).toBeLessThan(open.flight!.bounds.y[1]);
    const tiny = stageFrame(req(1280, 720, { companionHeightPx: 360, ceilingPx: 100 }));
    expect(tiny.flight).toBeNull();
    expect(tiny.notes.join()).toMatch(/hover/);
  });

  it('the landing area is the walk area at its nearest depth, inside the flight\'s width', () => {
    const f = stageFrame(req(1920, 1080));
    expect(f.flight!.landBounds.z).toEqual(f.walk!.z);
    expect(f.flight!.landBounds.x[1]).toBeCloseTo(Math.min(roamX(f.walk!, f.walk!.z[1])[1], f.flight!.bounds.x[1]), 9);
  });

  it('too narrow a stage for the body: no walk, with the reason', () => {
    const f = stageFrame(req(320, 720, { companionHeightPx: 360 }));
    expect(f.walk).toBeNull();
    expect(f.notes.join()).toMatch(/walk/);
  });
});

describe('whereIs: inside, crossing an edge, or wholly outside', () => {
  const f = stageFrame(req(1280, 720));
  const at = (x: number, y0 = 0, y1 = 0.68, r = 0.5) => whereIs(f, { x, z: 0, r, yMin: y0, yMax: y1 });
  it('anywhere in the walk bounds is inside', () => {
    for (const x of f.walk!.x) expect(at(x)).toEqual({ where: 'inside', edge: null });
  });
  it('past the right or left edge: crossing, then outside, by that edge', () => {
    const half = f.visible.width / 2;
    expect(at(half)).toEqual({ where: 'crossing', edge: 'right' });
    expect(at(-half)).toEqual({ where: 'crossing', edge: 'left' });
    expect(at(half + 2)).toEqual({ where: 'outside', edge: 'right' });
    expect(at(-half - 2)).toEqual({ where: 'outside', edge: 'left' });
  });
  it('above the top: crossing, then outside, by the top', () => {
    const h = f.visible.height;
    expect(at(0, h - 0.3, h + 0.3)).toEqual({ where: 'crossing', edge: 'top' });
    expect(at(0, h + 1, h + 1.7)).toEqual({ where: 'outside', edge: 'top' });
  });
});

describe('stageFrame: a walk needs only the standing body; the take-off keeps its wing spread (the walk range proof)', () => {
  // The standing body is narrower (0.3) than the take-off's swept wings (groundRadius 0.5).
  const STAND: BodyMetrics = { ...BODY, standRadius: 0.3 };
  for (const [w, h] of SIZES) {
    it(`${w}x${h}: the walk reaches the standing radius from the edge; the landing and take-off area keeps the ground radius`, () => {
      const f = stageFrame(req(w, h, { body: STAND })), old = stageFrame(req(w, h));
      expect(f.walk!.x[1]).toBeGreaterThan(old.walk!.x[1]);
      // At the walk extreme the standing body's circle just touches the frame's side, at every depth (the bound tapers
      // toward the camera): its tangent point, in the side's normal direction (1, k), projects onto the edge.
      const k = Math.tan((28 * Math.PI) / 360) * (w / h), s = Math.sqrt(1 + k * k);
      for (const z of [0, 0.25]) {
        const x = f.walk!.x[1] - (f.walk!.taper ?? 0) * Math.max(0, z);
        expect(project(f, { x: x + 0.3 / s, y: 0, z: z + (0.3 * k) / s }).x).toBeCloseTo(w, 3);
        expect(whereIs(f, { x, z, r: 0.3, yMin: 0, yMax: 0.68 }).where).toBe('inside');
        expect(whereIs(f, { x: x + 0.01, z, r: 0.3, yMin: 0, yMax: 0.68 }).where).toBe('crossing');
      }
      // Take-off and landing: only where the wider swept pose fits (the old walk bound, or the flight's own).
      if (f.flight) expect(f.flight.landBounds.x[1]).toBeLessThanOrEqual(old.walk!.x[1] + 1e-9);
    });
  }
  it('no standRadius (an older measurement): the walk is bounded as before', () => {
    expect(stageFrame(req(1280, 720)).walk).toEqual(stageFrame(req(1280, 720, { body: { ...BODY, standRadius: undefined } })).walk);
  });
});
