// Fix round 2 (the second look's findings 2 and 3, the engine's): each test is
// the reviewer's own case on the real D3 dragon (or the fox) on the OBS environment's stage. Every bone of every
// VISIBLE frame is checked against every marked rectangle, from the frame the layout changes on (hidden frames are exempt).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BOX, dragonPresent, FACE_CAM, MARKED as MARKED_, inside, say, scene, stage, PICTURE } from './marksV2.testkit.ts';
import { readMarks } from '../v2/obsMarks.ts';
import { project } from '../space/frame.ts';
import { MAX_ENGINE_STEP_S } from '../../companion/v2/engine.ts';
import type { StageHost } from './stageHost.ts';
import type { StageMarkedSources } from '@nakama/contracts/settings';

const CANVAS_PER_PICTURE = 1920 / PICTURE.widthPx;
/** The drawn body's leftmost bone, picture px. */
function leftmostPx(host: StageHost, skeleton: THREE.Object3D): number {
  const f = host.v2Frame!, v = new THREE.Vector3();
  skeleton.updateMatrixWorld(true);
  let min = Infinity;
  skeleton.traverse((o) => { if ((o as THREE.Bone).isBone) { o.getWorldPosition(v); min = Math.min(min, project(f, v).x); } });
  return min;
}
/** Steps the stage at `dt` for `seconds`; the worst overlap per rect over the VISIBLE frames, and how many were hidden. */
function run(host: StageHost, skeleton: THREE.Object3D, marked: StageMarkedSources, dt: number, seconds: number, done: () => boolean = () => false) {
  const f = host.v2Frame!, things = readMarks(marked, f.sizePx, new Set());
  const worst: Record<string, number> = Object.fromEntries(things.map((t) => [t.name, 0]));
  let hidden = 0, visible = 0;
  for (let i = 0; i < seconds / dt && !done(); i++) {
    host.update(dt);
    if (!skeleton.visible) { hidden++; continue; }
    visible++;
    for (const t of things) worst[t.name] = Math.max(worst[t.name]!, inside(f, skeleton, t.mark === 'perch' ? { ...t.rect, y0: t.rect.y0 + 12 } : t.rect));
  }
  return { worst, hidden, visible };
}

describe('fix round 2: the marks are kept before the body moves, and a body with no clear spot is hidden', () => {
  for (const dt of [1 / 60, MAX_ENGINE_STEP_S]) {
    it.skipIf(!dragonPresent)(`finding 2: a tall obstacle marked right ahead of a horizontal flight, inside the next frame's travel, at dt ${dt.toFixed(3)} s: 0 px from that frame on`, { timeout: 240_000 }, async () => {
      const { host, e, skeleton } = await stage('dragon');
      for (let i = 0; i < 5 / dt; i++) host.update(dt);
      expect(say(host, 'SKILL go_edge left').map((a) => a.outcome)).toEqual(['accepted']);
      const phase = () => (e as unknown as { air: { phase: string } | null }).air?.phase;
      // Into the horizontal flight, a stride in, the box still ahead (to the left).
      let prev = leftmostPx(host, skeleton), step = 0;
      for (let i = 0; i < 40 / dt; i++) {
        host.update(dt);
        const now = leftmostPx(host, skeleton);
        step = prev - now; prev = now;
        if (phase() === 'cross' && step > 1 && e.state.x > -0.3) break;
      }
      expect(phase()).toBe('cross');
      expect(step).toBeGreaterThan(1);
      // A full-height panel whose right edge is half the next frame's travel ahead of the drawn body: not overlapped now,
      // overlapped if the frame moves on the old route.
      const edgeCanvas = (prev - step / 2) * CANVAS_PER_PICTURE;
      const PANEL = { name: 'Panel', mark: 'obstacle' as const, rect: { x: Math.floor(edgeCanvas) - 120, y: 0, w: 120, h: 1080 } };
      const next = scene([BOX, FACE_CAM, PANEL]);
      host.setMarkedSources(next);
      const r = readMarks(next, host.v2Frame!.sizePx, new Set()).find((t) => t.name === 'panel')!.rect;
      expect(inside(host.v2Frame!, skeleton, r)).toBe(0); // clear of the drawn body when it is marked
      const after = run(host, skeleton, next, dt, 6);
      expect(after.worst.panel).toBe(0); // the changed frame itself, and every frame after it
      expect(after.worst.alert_box).toBe(0);
      expect(after.hidden).toBeGreaterThan(0); // inside its reach: hidden before it moved, then back where it is clear
      expect(skeleton.visible).toBe(true);
      expect(host.markedFloor()!.blockedAt(e.state.x, e.state.z, e.height ?? 0)).toBeNull();
    });
  }

  it.skipIf(!dragonPresent)('no false hide: the slice C flights (over the box, up on to the face cam, down off it) are drawn every frame', { timeout: 240_000 }, async () => {
    const { host, e, skeleton, logs } = await stage('dragon');
    const sitting = () => !e.going && e.state.clip === 'sit' && !e.state.queue.length;
    expect(say(host, 'SKILL go_perch face_cam').map((a) => a.outcome)).toEqual(['accepted']);
    const up = run(host, skeleton, MARKED_, 1 / 60, 40, sitting);
    expect(say(host, 'SKILL go_edge left').map((a) => a.outcome)).toEqual(['accepted']);
    const down = run(host, skeleton, MARKED_, 1 / 60, 40, () => !e.going && (e.height ?? 0) === 0);
    expect([up.hidden, down.hidden]).toEqual([0, 0]);
    expect({ ...up.worst, ...down.worst }).toEqual({ alert_box: 0, face_cam: 0 });
    expect(logs.some((l) => l.includes('it hides'))).toBe(false);
  });

  const STRIP = (y: number) => ({ name: 'Ticker', mark: 'obstacle' as const, rect: { x: 0, y, w: 1920, h: 1080 - y } });
  const settledLife = async (body: 'dragon' | 'fox') => { const s = await stage(body, scene([])); run(s.host, s.skeleton, scene([]), 1 / 60, 3); return s; };

  it.skipIf(!dragonPresent)('finding 3: a full-canvas obstacle marked over the dragon: hidden from that frame, kept hidden, drawn again clear once it goes', { timeout: 240_000 }, async () => {
    const { host, skeleton, logs } = await settledLife('dragon');
    const ALL = scene([{ name: 'Overlay', mark: 'obstacle', rect: { x: 0, y: 0, w: 1920, h: 1080 } }]);
    host.setMarkedSources(ALL);
    const blocked = run(host, skeleton, ALL, 1 / 60, 8);
    expect(blocked.visible).toBe(0); // no frame drawn inside it, the changed one included
    expect(logs.some((l) => l.includes('it hides (the overlay leaves it no clear spot'))).toBe(true);
    host.setMarkedSources(scene([]));
    const back = run(host, skeleton, scene([]), 1 / 60, 2);
    expect(back.visible).toBeGreaterThan(0);
    expect(skeleton.visible).toBe(true);
  });

  it.skipIf(!dragonPresent)('finding 3: a full-width strip marked under the dragon on the floor: hidden first, back hovering clear above it, down again when it goes; 0 px on every drawn frame', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await settledLife('dragon');
    const marked = scene([STRIP(700)]);
    host.setMarkedSources(marked);
    const blocked = run(host, skeleton, marked, 1 / 60, 12);
    expect(blocked.hidden).toBeGreaterThan(0); // the climb would cross the strip: it never climbs through it in sight
    expect(blocked.visible).toBeGreaterThan(0);
    expect(blocked.worst.ticker).toBe(0); // every drawn frame of the escape and of the held steady state
    expect(e.hovering).toBe(true);
    expect(skeleton.visible).toBe(true);
    host.setMarkedSources(scene([]));
    const down = run(host, skeleton, scene([]), 1 / 60, 30, () => !e.flying && !e.hovering && (e.height ?? 0) === 0);
    expect(down.hidden).toBe(0); // the strip is gone: it comes down in sight
    expect(e.height).toBe(0);
  });

  it.skipIf(!dragonPresent)('finding 3: a full-width strip with no sky above it for the dragon: hidden for as long as it stays', { timeout: 240_000 }, async () => {
    const { host, skeleton } = await settledLife('dragon');
    const marked = scene([STRIP(120)]);
    expect(host.v2Frame).not.toBeNull();
    host.setMarkedSources(marked);
    expect(host.markedFloor()!.clearSpot(0, 0, 0)).toBeNull(); // no spot is left clear of it
    const blocked = run(host, skeleton, marked, 1 / 60, 10);
    expect(blocked.visible).toBe(0);
    host.setMarkedSources(scene([]));
    run(host, skeleton, scene([]), 1 / 60, 1);
    expect(skeleton.visible).toBe(true);
  });

  it('finding 3, a ground body: the fox on a floor the strip covers is hidden, and drawn again clear once floor is free', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await settledLife('fox');
    const marked = scene([STRIP(700)]);
    host.setMarkedSources(marked);
    const blocked = run(host, skeleton, marked, 1 / 60, 10);
    expect(blocked.visible).toBe(0); // never drawn standing in the strip
    expect(host.v2Commands!.goTo(e.state.x + 0.5, e.state.z)).toEqual({ ok: false, reason: 'the ticker covers the whole floor' });
    host.setMarkedSources(scene([]));
    const back = run(host, skeleton, scene([]), 1 / 60, 4);
    expect(back.visible).toBeGreaterThan(0);
    expect(skeleton.visible).toBe(true);
  });
});
