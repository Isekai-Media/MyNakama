// Depth on the stage (finding 5, the stage follow-up): the fox drawn at near (2.5), default (1) and far (0.4) is
// one body moving toward or away from the lens. Its contact shadow, its presence in the frame and its speech bubble
// follow the scale it is drawn at, and its feet stay on the floor line at every depth step the floor band holds.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from '../host/stageHost.ts';
import { project } from '../space/frame.ts';
import { V2Presence } from './v2Presence.ts';
import { v2Metrics } from './v2Frame.ts';
import { WALL_REACH_SHARE } from './v2Places.ts';
import { BUBBLE_MARGIN_PX, BUBBLE_MIN_DOTS_PX, BUBBLE_MIN_TEXT_PX, bubbleSizePx, V2_BUBBLE } from '../look/bubble.ts';
import { DEPTH_STAGE_TOLERANCE as TOL, V2_SHADOW_WIDTH, drawnScale, floorHoldsScale, isCloseUp } from './v2Depth.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { DEPTH, depthOfStep } from '../../companion/v2/depth.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import type { RoamBounds } from '../../companion/behaviour.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const WORLD = plainObsStage();
const W = 1920, H = 1080;
/** Near, default and far (DEPTH's ends). */
const DEPTHS = [DEPTH.near, 1, DEPTH.far] as const;
/** Seconds the drawn scale takes to arrive (well past the ease's time constant). */
const SETTLE_S = 10 * DEPTH.easeS;

async function stage() {
  const { man, clips } = await foxClips();
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D()), e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) });
  host.attachEngine(e);
  host.layout({ widthPx: W, heightPx: H });
  host.update(1 / 60);
  return { host, e };
}
const run = (host: StageHost, s: number) => { for (let i = 0; i < s * 60; i++) host.update(1 / 60); };
async function at(k: number) {
  const s = await stage();
  s.e.setDepth(k);
  run(s.host, SETTLE_S);
  expect(Math.abs(drawnScale(s.e) - k)).toBeLessThan(TOL.arrived);
  return s;
}

describe('depth on the stage: the fox at near, default and far', () => {
  it('the contact shadow is drawn under it and scales with the drawn body', async () => {
    const widths: number[] = [];
    for (const k of DEPTHS) {
      const { host, e } = await at(k);
      const m = host.shadowMesh;
      expect(m.visible).toBe(true);
      expect(m.parent).not.toBeNull(); // in the stage's scene
      const want = e.scale.length * V2_SHADOW_WIDTH * k;
      expect(Math.abs(m.scale.x / want - 1)).toBeLessThan(TOL.shadowScale);
      expect(m.position.x).toBeCloseTo(e.state.x, 6); // under the body
      expect(m.position.z).toBeCloseTo(e.state.z, 6);
      widths.push(m.scale.x);
    }
    expect(Math.abs(widths[0]! / widths[1]! / DEPTH.near - 1)).toBeLessThan(TOL.shadowScale);
    expect(Math.abs(widths[2]! / widths[1]! / DEPTH.far - 1)).toBeLessThan(TOL.shadowScale);
  });

  it('the stage shadow switch hides the v2 shadow too, and brings it back', async () => {
    const { host } = await stage();
    host.setStageShadow(false);
    run(host, 0.1);
    expect(host.shadowMesh.visible).toBe(false);
    host.setStageShadow(true);
    run(host, 0.1);
    expect(host.shadowMesh.visible).toBe(true);
  });

  it('the bubble sits on the drawn head: its gap and size follow the drawn height', async () => {
    for (const k of DEPTHS) {
      const { host, e } = await at(k);
      const f = host.v2Frame!, crown = project(f, e.crownAt(new THREE.Vector3())!);
      const heightPx = e.scale.height * f.pxPerUnit * k;
      for (const text of [null, 'hello there']) {
        const room = crown.y - V2_BUBBLE.gap * heightPx - BUBBLE_MARGIN_PX; // a grown head near the top: no taller than the room above it
        const b = host.bubble(text)!, size = bubbleSizePx(heightPx, V2_BUBBLE.width, text, W, room);
        if (k === 1) expect(size).toEqual(bubbleSizePx(e.scale.height * f.pxPerUnit, V2_BUBBLE.width, text, W)); // the default is as before
        if (k === DEPTH.near && !text) expect(size.w).toBeGreaterThan(bubbleSizePx(e.scale.height * f.pxPerUnit, V2_BUBBLE.width, text, W).w); // it grows with the body
        expect(b.visible).toBe(true);
        expect(Math.abs(b.rectPx.maxX - b.rectPx.minX - size.w)).toBeLessThan(TOL.bubblePx);
        expect(Math.abs(crown.y - b.rectPx.maxY - V2_BUBBLE.gap * heightPx)).toBeLessThan(TOL.bubblePx); // the gap above the drawn crown
        if (text) expect(Math.abs((b.rectPx.minX + b.rectPx.maxX) / 2 - crown.x)).toBeLessThan(TOL.bubblePx); // words centred on the head
      }
    }
  });

  it('presence judges the drawn body: a grown body crosses a side its default size would not, and leaves by its drawn radius', async () => {
    const { host, e } = await stage();
    const f = host.v2Frame!, r = v2Metrics(e.scale).groundRadius;
    const t = Math.tan((f.fovDeg * Math.PI) / 360), kx = t * (W / H), reach = (rr: number) => rr * Math.sqrt(1 + kx * kx);
    const x = f.distance * kx - reach(r * WALL_REACH_SHARE) * 1.5; // inside at the default size, past the side at near (presence judges its drawn reach)
    const fake = (k: number) => ({ scale: e.scale, state: { ...e.state, x, z: 0 }, setDepth: () => ({ ok: false as const, reason: 'not-a-depth' as const, target: k, step: 0, now: k }), goTo: () => undefined }) as unknown as V2Engine;
    const p = new V2Presence();
    p.update(f, fake(1));
    expect(p.state!.where).toBe('inside');
    p.update(f, fake(DEPTH.near));
    expect(p.state!.where).toBe('crossing');
    const goes: number[] = [];
    for (const k of [1, DEPTH.near]) {
      const q = new V2Presence(), to: { x: number }[] = [];
      const g = { ...fake(k), goTo: (goal: { x: number }) => { to.push(goal); } } as unknown as V2Engine;
      expect(q.leave(f, g, 'right').ok).toBe(true);
      goes.push(to[0]!.x);
    }
    expect(goes[1]! - goes[0]!).toBeGreaterThan(reach(r) * (DEPTH.near - 1) - TOL.bubblePx / f.pxPerUnit); // wholly out at its drawn size
  });

  // The re-scoped criterion 3 (2026-11-19): the feet stay on the floor line at every depth step up to the
  // floor band's limit (floorHoldsScale, 1 + (near - far) / r); past it the body is in close-up and the frame crops
  // its feet, as a camera would. companion/v2/depth.ts is not capped by it.
  it('the feet stay on the floor line at every depth step the floor band holds; past its limit the body is in close-up', async () => {
    const { man, clips } = await foxClips();
    const settle = async (k: number) => {
      const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D()), e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) });
      host.attachEngine(e); host.layout({ widthPx: W, heightPx: H }); host.update(1 / 60);
      const f = host.v2Frame!, band = f.walk!.z, r = v2Metrics(e.scale).groundRadius;
      e.setDepth(k);
      run(host, SETTLE_S);
      const drawn = drawnScale(e), roam = (e as unknown as { body: { roam: RoamBounds } }).body.roam;
      expect(Math.abs(drawn - k)).toBeLessThan(TOL.arrived);
      expect(roam.z[0]).toBeLessThanOrEqual(roam.z[1]);
      return {
        band, r, limit: floorHoldsScale(band, r), closeUp: isCloseUp(drawn, band, r),
        front: project(f, { x: 0, y: 0, z: roam.z[1] + drawn * r }).y, // the nearest foot point of its region
        stands: project(f, { x: e.state.x, y: 0, z: e.state.z + drawn * r }).y, // where it stands
      };
    };
    const probe = await settle(1);
    const limit = probe.limit;
    expect(limit).toBeGreaterThan(1);
    expect(limit).toBeLessThan(DEPTH.near); // on this stage the limit is inside the engine's range: near is a close-up
    const steps = Array.from({ length: 2 * DEPTH.steps + 1 }, (_, i) => i - DEPTH.steps);
    const held = steps.filter((s) => depthOfStep(s) <= limit), past = steps.filter((s) => depthOfStep(s) > limit);
    expect(held).toContain(0);
    expect(held).toContain(-DEPTH.steps);
    for (const step of held) { // default, far and the near steps the band holds
      const k = depthOfStep(step), s = await settle(k);
      expect(s.closeUp, `step ${step} (k ${k.toFixed(3)})`).toBe(false);
      expect(s.front, `step ${step} (k ${k.toFixed(3)}): region's nearest foot`).toBeLessThanOrEqual(H + TOL.footPx);
      expect(s.stands, `step ${step} (k ${k.toFixed(3)}): where it stands`).toBeLessThanOrEqual(H + TOL.footPx);
    }
    const edge = await settle(limit); // the limit itself: the region's nearest foot is on the canvas bottom
    expect(edge.closeUp).toBe(false);
    expect(Math.abs(edge.front - H)).toBeLessThanOrEqual(TOL.footPx);
    expect(edge.stands).toBeLessThanOrEqual(H + TOL.footPx);
    expect(past.length).toBeGreaterThan(0);
    const beyond = await settle(depthOfStep(past[0]!)); // one step past: a close-up (nothing asserted about the feet)
    expect(beyond.closeUp).toBe(true);  });
});

describe('bubbleSizePx: the room above the head', () => {
  it('caps a grown cloud to the room it has, never below the readable floor, and changes nothing without a room', () => {
    expect(bubbleSizePx(600, 0.8, null, 1920, Infinity)).toEqual(bubbleSizePx(600, 0.8, null, 1920));
    const capped = bubbleSizePx(600, 0.8, 'hello there', 1920, 200);
    expect(capped.h).toBeLessThanOrEqual(200 + 1e-9);
    expect(bubbleSizePx(600, 0.8, 'hello there', 1920, 10).w).toBe(BUBBLE_MIN_TEXT_PX); // no room at all: still readable
    expect(bubbleSizePx(600, 0.8, null, 1920, 10).w).toBe(BUBBLE_MIN_DOTS_PX);
  });
});
