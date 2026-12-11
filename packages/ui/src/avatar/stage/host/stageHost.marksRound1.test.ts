// Each test is the
// reviewer's own failure case, on the real D3 dragon (or the fox) on the OBS environment's stage, every bone of
// every frame checked against every marked rectangle (marksV2.testkit.ts).
import { describe, expect, it } from 'vitest';
import { BOX, dragonPresent, FACE_CAM, inside, say, scene, stage, watchAll } from './marksV2.testkit.ts';
import { readMarks } from '../v2/obsMarks.ts';
import type { StageHost } from './stageHost.ts';
import type { CompanionEngine } from '../../companion/v2/engine.ts';
import type * as THREE from 'three';

const sitting = (e: CompanionEngine) => () => !e.going && e.state.clip === 'sit' && !e.state.queue.length;
/** Up on the face cam, sitting (the slice C proof's own way up). */
async function onTheFaceCam() {
  const s = await stage('dragon');
  expect(say(s.host, 'SKILL go_perch face_cam').map((a) => a.outcome)).toEqual(['accepted']);
  const up = watchAll(s.host, s.skeleton, sitting(s.e));
  expect(up.worst).toEqual({ alert_box: 0, face_cam: 0 });
  const marks = s.host.markedFloor()!, stand = marks.perchStand(marks.perches[0]!, s.e.state.z)!;
  expect(s.e.height).toBeCloseTo(stand.y, 3);
  return { ...s, stand };
}
/** On a free stretch (to the centimetre: the landing clip's own root motion carries it a few millimetres). */
const onFreeFloor = (host: StageHost, x: number) => { const m = host.markedFloor(); return !m || m.segments.some((g) => x >= g.x[0] - 0.01 && x <= g.x[1] + 0.01); };
const nowInside = (host: StageHost, skeleton: THREE.Object3D, rect: { x: number; y: number; w: number; h: number }) =>
  inside(host.v2Frame!, skeleton, readMarks(scene([{ name: 'r', mark: 'obstacle', rect }]), host.v2Frame!.sizePx, new Set())[0]!.rect);

describe('fix round 1: the OBS marks hold on every path', () => {
  it.skipIf(!dragonPresent)('finding 1: on the face cam, a walk or a locomote along the top stays on the top; a goal off it leaves by the air', { timeout: 240_000 }, async () => {
    const { host, e, skeleton, stand } = await onTheFaceCam();
    const cmd = host.v2Commands!;
    const onTop = () => {
      const w = watchAll(host, skeleton, () => !e.going, 15);
      expect(w.worst.face_cam).toBe(0); // never down through the camera's picture
      expect(w.minHeight).toBeGreaterThanOrEqual(stand.y - 1e-3); // it walked on the top, never dropped off it
      expect(e.height).toBeCloseTo(stand.y, 3);
      expect(e.state.x).toBeGreaterThanOrEqual(stand.run[0] - 1e-3);
      expect(e.state.x).toBeLessThanOrEqual(stand.run[1] + 1e-3);
    };
    expect(cmd.play('walk')).toEqual({ ok: true, reason: 'walks along the top' });
    onTop();
    expect(cmd.goTo(stand.run[0] + (stand.run[1] - stand.run[0]) * 0.2, e.state.z)).toEqual({ ok: true, reason: 'walks along the top' });
    onTop();
    // Off the top, far to the left past the box: up, across, down on a free landing column.
    expect(cmd.goTo(-100, e.state.z)).toEqual({ ok: true, reason: 'flies down off the top' });
    const down = watchAll(host, skeleton, () => !e.going && (e.height ?? 0) === 0, 40);
    expect(down.worst).toEqual({ alert_box: 0, face_cam: 0 });
    expect(e.height).toBe(0);
    expect(onFreeFloor(host, e.state.x), String(e.state.x) + JSON.stringify(host.markedFloor()!.segments.map((g) => g.x))).toBe(true);
  });

  it.skipIf(!dragonPresent)('finding 2: the box marked taller ahead of a flight already over the floor: it climbs above the new top and lands past it', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    watchAll(host, skeleton, () => false, 5);
    const left = host.markedFloor()!.segments[0]!;
    expect(say(host, 'SKILL go_edge left').map((a) => a.outcome)).toEqual(['accepted']);
    const before = watchAll(host, skeleton, () => !!e.flying && (e.height ?? 0) > 0.3, 40);
    expect(before.worst.alert_box).toBe(0);
    const planned = e.airPlan!.cruise;
    // The same box, its top now far above the cruise the flight planned over it (the streamer resized it in OBS).
    const next = scene([{ ...BOX, rect: { x: 560, y: 520, w: 160, h: 540 } }, FACE_CAM]);
    host.setMarkedSources(next);
    host.update(1 / 60); // the next frame checks the rest of the way against the new floor
    expect(e.hovering).toBe(false);
    expect(e.airPlan!.cruise).toBeGreaterThan(planned + 0.1); // planned again from where it is, higher
    const after = watchAll(host, skeleton, () => !e.flying && !e.going, 60, next);
    expect(after.worst).toEqual({ alert_box: 0, face_cam: 0 }); // never one bone inside the taller box
    expect(e.height).toBe(0);
    expect(e.state.x).toBeLessThan(left.x[1] + 0.01); // past it, on the left stretch
  });

  it.skipIf(!dragonPresent)('finding 2: the box marked up to the ceiling mid-flight: no way over is left, so it holds in the air, refused by its name', { timeout: 240_000 }, async () => {
    const { host, e, skeleton, logs } = await stage('dragon');
    watchAll(host, skeleton, () => false, 5);
    expect(say(host, 'SKILL go_edge left').map((a) => a.outcome)).toEqual(['accepted']);
    watchAll(host, skeleton, () => !!e.flying && (e.height ?? 0) > 0.3, 40);
    const next = scene([{ ...BOX, rect: { x: 560, y: 0, w: 160, h: 1080 } }, FACE_CAM]);
    host.setMarkedSources(next);
    const held = watchAll(host, skeleton, () => false, 10, next);
    expect(held.worst).toEqual({ alert_box: 0, face_cam: 0 });
    expect(e.hovering).toBe(true);
    expect(e.going).toBe(false); // the lane sees it held, not on its way
    expect(logs.some((l) => /holds in the air \(the way is shut: there is no room above the alert box/.test(l))).toBe(true);
    expect(host.moveState()?.zone).toBe('in_the_air');
    expect(say(host, 'SKILL go_perch face_cam').map((a) => a.outcome)).toEqual(['accepted']); // a new place takes it on from the air
  });

  it.skipIf(!dragonPresent)('finding 2: a tall panel marked mid-flight that shuts the far floor: it never crosses it, and comes down on the floor still free', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    watchAll(host, skeleton, () => false, 5);
    const x0 = e.state.x;
    expect(say(host, 'SKILL go_edge left').map((a) => a.outcome)).toEqual(['accepted']);
    watchAll(host, skeleton, () => !!e.flying && (e.height ?? 0) > 0.3 && e.state.x < x0 - 0.1, 40);
    expect(e.flying).toBe(true);
    // A tall panel between the box and the left wall, its top well above the cruise: no free floor is left past the box.
    const TALL = { name: 'Tall Panel', mark: 'obstacle' as const, rect: { x: 200, y: 560, w: 120, h: 500 } }, next = scene([BOX, FACE_CAM, TALL]);
    host.setMarkedSources(next);
    const after = watchAll(host, skeleton, () => !e.flying && !e.going, 60, next);
    expect(after.worst).toEqual({ alert_box: 0, face_cam: 0, tall_panel: 0 });
    expect(e.hovering).toBe(false);
    expect(e.height).toBe(0);
    expect(onFreeFloor(host, e.state.x)).toBe(true); // the one stretch still free (between the box and the face cam)
  });

  it.skipIf(!dragonPresent)('finding 3: a full-width bottom strip leaves nowhere to walk: floor moves are refused by its name; the dragon holds in the air above it', { timeout: 240_000 }, async () => {
    const STRIP = { name: 'Ticker', mark: 'obstacle' as const, rect: { x: 0, y: 700, w: 1920, h: 380 } }, marked = scene([STRIP]);
    const { host, e, skeleton } = await stage('dragon', marked);
    expect(host.markedFloor()!.segments).toEqual([]);
    expect(host.v2Region).not.toBeNull(); // never free movement
    const why = 'the ticker covers the whole floor';
    expect(host.move({ v: 1, cmd: 'move', place: 'left' })).toMatchObject({ outcome: 'refused', reason: why });
    expect(host.move({ v: 1, cmd: 'move', action: 'patrol' })).toMatchObject({ outcome: 'refused', reason: why });
    expect(host.v2Commands!.goTo(0, 0)).toEqual({ ok: false, reason: why });
    expect(host.v2Commands!.play('walk')).toEqual({ ok: false, reason: why });
    watchAll(host, skeleton, () => false, 12, marked);
    expect(e.hovering).toBe(true);
    expect(nowInside(host, skeleton, STRIP.rect)).toBe(0); // drawn clear above it
    // The strip goes: it comes down on the floor and its life is back.
    host.setMarkedSources(scene([]));
    watchAll(host, skeleton, () => !e.flying && !e.hovering && (e.height ?? 0) === 0, 30, marked);
    expect(e.height).toBe(0);
  });

  it('finding 3, a ground body: the fox stands still where it is and is refused every floor move by the strip\'s name', { timeout: 240_000 }, async () => {
    const STRIP = { name: 'Ticker', mark: 'obstacle' as const, rect: { x: 0, y: 700, w: 1920, h: 380 } }, marked = scene([STRIP]);
    const { host, e, skeleton } = await stage('fox', marked);
    expect(host.v2Region).not.toBeNull();
    const x0 = e.state.x, z0 = e.state.z;
    expect(host.v2Commands!.goTo(x0 + 0.5, z0)).toEqual({ ok: false, reason: 'the ticker covers the whole floor' });
    watchAll(host, skeleton, () => false, 12, marked);
    expect(Math.abs(e.state.x - x0)).toBeLessThan(0.05);
    expect(Math.abs(e.state.z - z0)).toBeLessThan(0.05);
  });

  // Since the face cam is a no-movement zone in every scene: this world carries its
  // own box (obs_stage_facecam), so the source unmarked (or OBS gone) leaves the world's face cam, and its top, where they were.
  it.skipIf(!dragonPresent)('finding 4: the face cam unmarked after landing: the world\'s own face cam is still there, so it stays on its top', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await onTheFaceCam();
    const next = scene([BOX]);
    host.setMarkedSources(next);
    expect(host.moveRegistry().places.map((p) => p.name)).not.toContain('face_cam');
    expect(host.moveRegistry().places.map((p) => p.name)).toContain('facecam_top');
    const w = watchAll(host, skeleton, () => false, 5, next);
    expect(w.worst.alert_box).toBe(0);
    expect(e.height).toBeGreaterThan(0.3);
    expect(host.moveState()?.zone).toBe('facecam_top');
  });

  it.skipIf(!dragonPresent)('finding 4: OBS gone (the marks cleared) after landing: it stays on the world\'s own face cam', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await onTheFaceCam();
    host.setMarkedSources({ scene: '', canvas: { w: 0, h: 0 }, marked: [] });
    watchAll(host, skeleton, () => false, 5);
    expect(e.height).toBeGreaterThan(0.3);
    expect(host.moveState()?.zone).toBe('facecam_top');
  });

  it.skipIf(!dragonPresent)('finding 4: the face cam unmarked while it flies up to it: it comes down on free floor instead', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    expect(say(host, 'SKILL go_perch face_cam').map((a) => a.outcome)).toEqual(['accepted']);
    watchAll(host, skeleton, () => !!e.flying && (e.height ?? 0) > 0.2, 30);
    const next = scene([BOX]);
    host.setMarkedSources(next);
    const w = watchAll(host, skeleton, () => !e.flying && !e.going && (e.height ?? 0) === 0, 40, next);
    expect(w.worst.alert_box).toBe(0);
    expect(e.height).toBe(0);
    expect(onFreeFloor(host, e.state.x)).toBe(true);
  });
});

