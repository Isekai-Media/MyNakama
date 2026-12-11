// Depth through scale (finding 5): the frozen contract (setDepth, its range, steps and limits) and the body's side of it,
// on the fox. The scripted proof measures near, default and far as the body's drawn height on a stage frame,
// against the same seeded run without depth.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { V2Engine } from './engine.ts';
import { DEPTH, depthOfStep, depthRadius, depthStep, roamAtDepth, wallsNear } from './depth.ts';
import { foxClips, foxSkeleton } from './testkit.ts';
import { stageFrame, project } from '../../stage/space/frame.ts';
import { v2Metrics } from '../../stage/v2/v2Frame.ts';
import { roamX, type RoamBounds } from '../behaviour.ts';

const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const fox = async (opts: { seed?: number } = {}) => {
  const { man, clips } = await foxClips();
  return new V2Engine(man, clips, await foxSkeleton(), { random: seeded(opts.seed ?? 7) });
};
const run = (e: V2Engine, seconds: number, each?: () => void) => { for (let i = 0; i < Math.round(seconds * 60); i++) { e.update(1 / 60); each?.(); } };

describe('the depth ladder (data)', () => {
  it('four geometric steps each side, 0.4 far to 2.5 near, the default at step 0', () => {
    const ladder = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(depthOfStep);
    expect(ladder[0]).toBeCloseTo(DEPTH.far, 9);
    expect(ladder[4]).toBe(1);
    expect(ladder[8]).toBeCloseTo(DEPTH.near, 9);
    for (let i = 1; i < ladder.length; i++) expect(ladder[i]!).toBeGreaterThan(ladder[i - 1]!);
    for (let s = -4; s <= 4; s++) expect(depthStep(depthOfStep(s))).toBeCloseTo(s, 9);
  });

  it('the walls: the sides come in by the extra radius along the frustum slope, the near edge by the radius', () => {
    const base: RoamBounds = { x: [-2, 2], z: [-0.5, 0.5], taper: 0.75 };
    const r = 0.3, slope = Math.sqrt(1 + 0.75 ** 2);
    const at2 = roamAtDepth(base, 2, r);
    expect(at2.x[1]).toBeCloseTo(2 - r * slope, 9);
    expect(at2.x[0]).toBeCloseTo(-2 + r * slope, 9);
    expect(at2.z).toEqual([-0.5, 0.2]);
    expect(roamAtDepth(base, 0.5, r).x[1]).toBeGreaterThan(2); // smaller: the walls go out
    expect(roamAtDepth(base, 10, r).z).toEqual([-0.5, -0.5]); // never past the far edge
    const w = wallsNear(base, r)!;
    const [lo, hi] = roamX(roamAtDepth(base, w, r), -0.5);
    expect(hi - lo).toBeCloseTo(0, 9); // at the walls' end the region is a line, no narrower
  });
});

describe('setDepth (the frozen contract)', () => {
  it('starts at the default; closer and further walk the ladder; default comes home', async () => {
    const e = await fox();
    expect(e.depthLayer.state).toMatchObject({ ok: true, target: 1, step: 0, now: 1, limit: null, held: false, by: null });
    const one = e.setDepth('closer');
    expect(one).toMatchObject({ ok: true, limit: null, held: false });
    expect(one.step).toBeCloseTo(1, 9);
    expect(e.setDepth('closer').target).toBeCloseTo(depthOfStep(2), 9);
    expect(e.setDepth('default')).toMatchObject({ target: 1, step: 0 });
    expect(e.setDepth('further').target).toBeCloseTo(depthOfStep(-1), 9);
  });

  it('at an end it says so: the end it stands on, held when asked past it, what set it', async () => {
    const e = await fox();
    for (let i = 0; i < DEPTH.steps - 1; i++) expect(e.setDepth('closer')).toMatchObject({ ok: true, limit: null });
    expect(e.setDepth('closer')).toMatchObject({ ok: true, limit: 'near', held: false, by: 'range' });
    expect(e.setDepth('closer')).toMatchObject({ ok: true, target: DEPTH.near, limit: 'near', held: true, by: 'range' });
    expect(e.setDepth(99)).toMatchObject({ target: DEPTH.near, limit: 'near', held: true });
    expect(e.setDepth(0.01)).toMatchObject({ target: DEPTH.far, limit: 'far', held: true, by: 'range' });
    expect(e.setDepth('further')).toMatchObject({ target: DEPTH.far, limit: 'far', held: true });
    expect(e.setDepth(1.4)).toMatchObject({ ok: true, target: 1.4, limit: null, held: false });
    expect(e.setDepth(1.4).step).toBeCloseTo(depthStep(1.4), 9); // between steps: fractional
  });

  it('a non-finite number is refused, the target unchanged', async () => {
    const e = await fox();
    e.setDepth(2);
    expect(e.setDepth(Number.NaN)).toMatchObject({ ok: false, reason: 'not-a-depth', target: 2 });
    expect(e.setDepth(Infinity)).toMatchObject({ ok: false, reason: 'not-a-depth', target: 2 });
  });

  it('a narrow stage brings the near end down to what its walls hold: by walls', async () => {
    const e = await fox();
    const r = depthRadius(e.scale), slope = Math.sqrt(1 + 0.6 ** 2);
    e.setRoam({ x: [-r * slope * 0.5, r * slope * 0.5], z: [0, 0], taper: 0.6 }); // room for 1.5 times its size
    e.update(1 / 60);
    const a = e.setDepth(DEPTH.near);
    expect(a).toMatchObject({ ok: true, limit: 'near', held: true, by: 'walls' });
    expect(a.target).toBeCloseTo(1.5, 9);
  });
});

describe('the body at depth', () => {
  /** The fox's drawn height on a 1920x1080 OBS-like frame: its crown over its feet, in pixels. */
  const frameFor = (e: V2Engine) => stageFrame({
    sizePx: { widthPx: 1920, heightPx: 1080 }, companionHeightPx: 240, groundLinePx: 54, ceilingPx: 0, fovDeg: 30,
    depth: [-0.4, 0.2], minAltitude: 0, body: v2Metrics(e.scale), flat: false,
  });
  /** Drawn on the frame: `flat` measures the crown at the feet's depth (the body's own height), else where it is (the crown sits ahead of the feet, so perspective adds a little). */
  const drawnHeight = (e: V2Engine, f: ReturnType<typeof frameFor>, flat = true) => {
    const c = e.crownAt(new THREE.Vector3())!, feet = e.object.position;
    return project(f, { x: feet.x, y: feet.y, z: feet.z }).y - project(f, { x: c.x, y: c.y, z: flat ? feet.z : c.z }).y;
  };

  it('scripted: near, default and far, each measured as the drawn height against the same run at the default', async () => {
    for (const [ask, want] of [[DEPTH.near, DEPTH.near], ['default', 1], [DEPTH.far, DEPTH.far]] as const) {
      const plain = await fox({ seed: 11 }), deep = await fox({ seed: 11 });
      plain.hold(true); deep.hold(true); // standing on its base: the same pose in both runs
      deep.setDepth(ask);
      run(plain, 4); run(deep, 4);
      const f = frameFor(plain), ratio = drawnHeight(deep, f) / drawnHeight(plain, f);
      expect(ratio).toBeCloseTo(want, 2);
      const seen = drawnHeight(deep, f, false) / drawnHeight(plain, f, false); // as the camera sees it, the head nearer the lens
      expect(seen / want).toBeGreaterThan(0.95);
      expect(seen / want).toBeLessThan(1.06);
      expect(deep.depthLayer.now).toBeCloseTo(want, 3);
      expect(deep.object.position.y).toBeCloseTo(0, 9); // its feet on the ground line
      expect(deep.object.scale.y / plain.object.scale.y).toBeCloseTo(want, 3);
    }
  });

  it('eases there, never a pop: each frame a small share of the way, the scale only ever rising', async () => {
    const e = await fox();
    e.hold(true);
    e.setDepth(DEPTH.near);
    let last = e.depthLayer.now, biggest = 0;
    run(e, 4, () => { const k = e.depthLayer.now; expect(k).toBeGreaterThanOrEqual(last); biggest = Math.max(biggest, k - last); last = k; });
    expect(biggest).toBeLessThan(0.06); // one 60 fps frame moves well under a tenth of the 1.5 span
    expect(last).toBeCloseTo(DEPTH.near, 3);
  });

  it('off the ground its lift is held: only the body grows', async () => {
    const plain = await fox(), deep = await fox();
    for (const e of [plain, deep]) e.hold(true);
    deep.setDepth(2);
    run(plain, 2); run(deep, 2);
    const root = (e: V2Engine) => e.object.getObjectByName(e.body.man.skeleton.root)!;
    for (const e of [plain, deep]) root(e).position.y += 1; // lift both roots well above the air threshold
    for (const e of [plain, deep]) e.depthLayer.step(0, e.body);
    const rootY = (e: V2Engine) => { e.object.updateMatrixWorld(true); return root(e).getWorldPosition(new THREE.Vector3()).y; };
    const liftPlain = rootY(plain), liftDeep = rootY(deep);
    // the deep root sits higher only by its own grown rest offset and the air threshold's share, never by twice the lift
    const restGap = (liftPlain - plain.object.position.y);
    expect(liftDeep).toBeLessThan(liftPlain + restGap); // without the hold it would be about twice liftPlain
    expect(deep.object.position.y).toBeLessThan(0); // the body was lowered to hold the lift
  });

  it('a bigger body strides further: its ground speed grows with it', async () => {
    const plain = await fox({ seed: 5 }), deep = await fox({ seed: 5 });
    for (const e of [plain, deep]) e.hold(true);
    deep.setDepth(2);
    run(plain, 4); run(deep, 4); // eased to 2 before it walks
    expect(deep.body.stride).toBeCloseTo(2, 3);
    /** Ground covered per second while the walk clip plays, the same seeded walk in both runs. */
    const walked = (e: V2Engine) => {
      e.goTo({ x: e.state.x, z: e.state.z + 6 }); // straight ahead: no turn first
      let path = 0, t = 0, p = { x: e.state.x, z: e.state.z };
      run(e, 3, () => { const s = e.state; if (s.clip === 'walk') { path += Math.hypot(s.x - p.x, s.z - p.z); t += 1 / 60; } p = { x: s.x, z: s.z }; });
      return path / t;
    };
    const vPlain = walked(plain), vDeep = walked(deep);
    expect(vPlain).toBeGreaterThan(0.05);
    expect(vDeep / vPlain).toBeCloseTo(2, 1);
  });

  it('the walls come in as it grows: a body by a side is pushed in, never drawn past it', async () => {
    const e = await fox(), base: RoamBounds = { x: [-1.5, 1.5], z: [0, 0], taper: 0.6 };
    e.setRoam(base);
    e.hold(true);
    e.body.actor.x = 1.5; e.object.position.x = 1.5; // standing right on the default-size wall
    e.setDepth(2);
    const r = depthRadius(e.scale);
    run(e, 4, () => {
      const [, hi] = roamX(roamAtDepth(base, e.depthLayer.now, r), e.state.z);
      expect(e.state.x).toBeLessThanOrEqual(hi + 1e-9);
    });
    expect(e.state.x).toBeCloseTo(roamX(roamAtDepth(base, 2, r), 0)[1], 3);
    expect(e.body.roam!.x[1]).toBeCloseTo(roamAtDepth(base, 2, r).x[1], 3);
  });

  it('a body already outside the walls (leaving the frame on purpose) is left to its own road, not pulled in', async () => {
    const e = await fox(), base: RoamBounds = { x: [-1.5, 1.5], z: [0, 0], taper: 0.6 };
    e.setRoam(base);
    e.hold(true);
    e.update(1 / 60);
    e.body.actor.x = 3; e.object.position.x = 3; // out past the right side
    e.setDepth(2);
    run(e, 1);
    expect(e.state.x).toBeCloseTo(3, 6);
  });

  it('a new region from the stage is read as the default-size one, and a target past its walls comes down', async () => {
    const e = await fox();
    e.setDepth(DEPTH.near);
    run(e, 1);
    const r = depthRadius(e.scale), slope = Math.sqrt(1 + 0.6 ** 2);
    e.setRoam({ x: [-r * slope, r * slope], z: [0, 0], taper: 0.6 }); // room for twice its size
    e.update(1 / 60);
    expect(e.depthLayer.target).toBeCloseTo(2, 9);
    expect(e.body.roam!.x[1]).toBeLessThan(r * slope); // the written region is the narrowed one
  });

  it('fix 1: at the near end a one-shot with travel is judged by its grown stride, and one let play stays inside', async () => {
    /** The leap's ground travel at the default size, measured on a body with no walls. */
    const plain = await fox();
    plain.hold(true);
    const x0 = plain.state.x;
    plain.body.actor.yaw = Math.PI / 2; // facing +x
    plain.play('leap'); run(plain, 3);
    const d = plain.state.x - x0;
    expect(d).toBeGreaterThan(0.3);
    const base: RoamBounds = { x: [-3, 3], z: [0, 0], taper: 0 };
    const deep = await fox();
    deep.setRoam(base); deep.hold(true);
    deep.setDepth(DEPTH.near); run(deep, 4);
    expect(deep.depthLayer.now).toBeCloseTo(DEPTH.near, 3);
    const hi = roamAtDepth(base, DEPTH.near, depthRadius(deep.scale)).x[1];
    const place = (x: number) => { deep.body.actor.x = x; deep.body.actor.z = 0; deep.body.actor.yaw = Math.PI / 2; deep.object.position.x = x; };
    place(hi - 1.75 * d); // the default-size leap would land inside; the grown one does not
    expect(deep.wouldLeave('leap')).toBe(true);
    place(hi - 2.75 * d); // room for the grown leap
    expect(deep.wouldLeave('leap')).toBe(false);
    deep.play('leap');
    run(deep, 3, () => expect(deep.state.x).toBeLessThanOrEqual(hi + 1e-6));
  });

  it('fix 2: a stage resize while it stands at 2.5 never inverts the walls, and its moves are not refused', async () => {
    const e = await fox(), r = depthRadius(e.scale);
    e.setRoam({ x: [-3, 3], z: [-2, 0], taper: 0 });
    e.hold(true);
    e.setDepth(DEPTH.near); run(e, 4);
    e.body.actor.x = 0; e.body.actor.z = -0.6; e.body.actor.yaw = Math.PI; // facing the far edge
    e.setRoam({ x: [-r, r], z: [-2, 0], taper: 0 }); // room for twice its size: now 2.5 is past the new near end
    let frames = 0;
    run(e, 1.5, () => {
      const b = e.body.roam!;
      expect(b.x[1] - b.x[0]).toBeGreaterThanOrEqual(-1e-9);
      expect(e.wouldLeave('shake')).toBe(false);
      expect(e.wouldLeave('pounce')).toBe(false);
      frames++;
    });
    expect(frames).toBe(90);
    expect(e.depthLayer.target).toBeCloseTo(2, 9);
  });

  it('the crown rides the grown head: the bubble stays on top', async () => {
    const plain = await fox({ seed: 3 }), deep = await fox({ seed: 3 });
    for (const e of [plain, deep]) e.hold(true);
    deep.setDepth(2);
    run(plain, 3); run(deep, 3);
    expect(deep.crownAt(new THREE.Vector3())!.y / plain.crownAt(new THREE.Vector3())!.y).toBeCloseTo(2, 2);
  });
});
