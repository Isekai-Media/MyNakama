// A streamer's OBS scene at 2K (2560x1440), the
// v2 dragon on the OBS stage, and the moves the daemon sends.
//
// (a) THE CAMERA PERCH. The settings: `facecamRect {x:1810, y:756, w:722, h:455}` on 2560x1440, and the OBS
//     source `Camera` of the scene `2k Gaming` marked a perch. That source's transform in the OBS scene file: pos
//     (1899, 633), scale 0.7749 x 0.7745, crop left 534, top 202, right 644, bottom 0, a 3840x2160 capture input. On that
//     build the face cam's zone stayed beside the source (the scene list offered `facecam_top` as well as `camera`), and
//     that happens only when the IoU rule (`sameBox`, 0.5) fails, so the input ran at 3840x2160: the source's rectangle is
//     (3840-1178) x (2160-202) scaled, 2063 x 1516 from (1899, 633), past the canvas, IoU 0.09. The face cam's zone then
//     stood over the camera's own column, and "camera" was refused "the facecam is in the way up there" (log lines 935,
//     1241, 1260, 1273, 1459). The 1080p reading of the same transform (575 x 680, IoU 0.57) is the control.
// (b) THE EDGES, measured in px against the 2560 canvas's border.
// (c) A LITTLE TO THE SIDE: a few steps, never a run to a place.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SKILL_BOOK, resolveSkill } from '@nakama/contracts/skillBook';
import type { MoveRequest } from '@nakama/contracts/body';
import type { StageMarkedSources } from '@nakama/contracts/settings';
import { command, dragonPresent, FPS, stage, settled } from './marksV2.testkit.ts';
import { project } from '../space/frame.ts';
import type { StageHost } from './stageHost.ts';
import type { MarkedFloor } from '../v2/v2Marks.ts';

const CANVAS = { w: 2560, h: 1440 };
/** A streamer's face-cam rectangle (settings.json `streamerSetup.facecamRect`). */
const FACECAM_2K = { x: 1810, y: 756, w: 722, h: 455 };
/** The `Camera` source at the 3840x2160 input size, and the 1080p control. */
const CAMERA_4K = { x: 1899, y: 633, w: 2063, h: 1516 };
const CAMERA_1080 = { x: 1899, y: 633, w: 575, h: 680 };
const scene2k = (rect: { x: number; y: number; w: number; h: number }): StageMarkedSources => ({ scene: '2k Gaming', canvas: CANVAS, marked: [{ name: 'Camera', mark: 'perch', rect }] });
/** A face cam high in the middle: the floor is free from wall to wall. */
const HIGH_FACECAM = { x: 1100, y: 40, w: 360, h: 200 };
/** His companion size (settings.json `companion.size`). */
const COMPANION_SIZE = 1;
const NONE: StageMarkedSources = { scene: '2k Gaming', canvas: CANVAS, marked: [] };

/** How long a move has to arrive. */
const ARRIVE_S = 25;
/** It sits on the top: its base within this of the top's height (m), and over the top's run. */
const ON_TOP_M = 0.02;

async function onScene2k(marked: StageMarkedSources, facecam = FACECAM_2K) {
  const s = await stage('dragon', marked);
  s.host.setSize(COMPANION_SIZE); // his companion.size (the testkit sets 0.75)
  s.host.layout({ widthPx: CANVAS.w, heightPx: CANVAS.h });
  s.host.setFacecamRect(facecam, CANVAS);
  s.host.update(1 / FPS);
  return s;
}
const marksOf = (host: StageHost) => (host as unknown as { v2Commands: { host: { marks(): MarkedFloor } } }).v2Commands.host.marks();
const move = (host: StageHost, r: MoveRequest) => host.move(command(r) as never);
/** What the daemon sends for one book row. */
const row = (host: StageHost, name: string, arg = '') => {
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg });
  if (!r.ok) throw new Error(`the book refused ${name} ${arg}: ${r.why}`);
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return steps.map((s) => move(host, s));
};
const runUntil = (host: StageHost, done: () => boolean, seconds = ARRIVE_S) => { for (let i = 0; i < seconds * FPS && !done(); i++) host.update(1 / FPS); };

/** The drawn body's sides in picture px (every bone projected): its left, its right, and its half width. */
function drawn(host: StageHost, skeleton: THREE.Object3D) {
  const f = host.v2Frame!, v = new THREE.Vector3();
  let x0 = Infinity, x1 = -Infinity;
  skeleton.updateMatrixWorld(true);
  skeleton.traverse((o) => { if (!(o as THREE.Bone).isBone) return; o.getWorldPosition(v); const p = project(f, v); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); });
  return { x0, x1, half: (x1 - x0) / 2, W: f.sizePx.widthPx };
}

describe('slice A (a): the camera perch in a 2K face-cam scene, where the face cam and the Camera source are one camera', () => {
  for (const [label, rect] of [['the 3840x2160 input', CAMERA_4K], ['the 1080p control', CAMERA_1080]] as const) {
    it.skipIf(!dragonPresent)(`from the left edge, "camera" is accepted and it lands on the camera's top (${label})`, { timeout: 120_000 }, async () => {
      const { host, e } = await onScene2k(scene2k(rect));
      const m = marksOf(host);
      expect(m.perches.map((p) => p.name), 'the setup: the Camera source is a perch').toContain('camera');
      // Where the ask came from (log line 934: "left_edge, walk"): the far side of the floor.
      expect(move(host, { field: 'place', name: 'left_edge' }).outcome).toBe('accepted');
      runUntil(host, settled(host));
      const a = move(host, { field: 'place', name: 'camera' });
      expect(a.outcome, a.reason).toBe('accepted');
      runUntil(host, settled(host));
      const cam = m.perches.find((p) => p.name === 'camera')!, stand = m.perchStand(cam, e.state.z)!;
      expect(Math.abs((e.height ?? 0) - stand.y), `it is not on the top: height ${(e.height ?? 0).toFixed(3)} m, top ${stand.y.toFixed(3)} m`).toBeLessThan(ON_TOP_M);
      expect(m.perchUnder(e.state.x, e.state.z, e.height ?? 0)?.name).toBe('camera');
    });

    it.skipIf(!dragonPresent)(`the face cam is no second solid over the camera's column, and "facecam_top" sits on the same top (${label})`, { timeout: 120_000 }, async () => {
      const { host, e } = await onScene2k(scene2k(rect));
      const m = marksOf(host);
      expect(m.things.filter((t) => t.zone).map((t) => t.name), 'the face cam\'s zone is the Camera source').toEqual([]);
      const a = move(host, { field: 'place', name: 'facecam_top' });
      expect(a.outcome, a.reason).toBe('accepted');
      runUntil(host, settled(host));
      expect(m.perchUnder(e.state.x, e.state.z, e.height ?? 0)?.name).toBe('camera');
    });
  }

  it('a small marked obstacle inside the face cam is not the face cam (its zone stays)', async () => {
    const { host } = await onScene2k({ scene: '2k Gaming', canvas: CANVAS, marked: [{ name: 'Alert', mark: 'obstacle', rect: { x: 1900, y: 800, w: 120, h: 120 } }] });
    expect(marksOf(host).things.filter((t) => t.zone).length).toBe(1);
  });
});

describe('slice A (b): the edges in px against the 2560x1440 canvas', () => {
  for (const [name, side, energy] of [['left_edge', 'left', null], ['right_edge', 'right', null], ['left_edge', 'left', 'lively'], ['right_edge', 'right', 'lively']] as const) {
    it.skipIf(!dragonPresent)(`"${name}"${energy ? ` at ${energy} (it runs)` : ''} with a free floor stops no further from the ${side} border than the body's own half width`, { timeout: 120_000 }, async () => {
      const { host, skeleton } = await onScene2k(NONE, HIGH_FACECAM);
      if (energy) expect(move(host, { field: 'energy', name: energy }).outcome).toBe('accepted');
      if (side === 'left') { move(host, { field: 'place', name: 'right' }); runUntil(host, settled(host)); }
      const a = move(host, { field: 'place', name });
      expect(a.outcome, a.reason).toBe('accepted');
      runUntil(host, settled(host));
      const d = drawn(host, skeleton), gap = side === 'left' ? d.x0 : d.W - d.x1;
      expect(gap, `${name}: the drawn body's ${side} side is ${gap.toFixed(0)} px from the border (its half width ${d.half.toFixed(0)} px)`).toBeLessThanOrEqual(d.half);
      expect(gap, `${name}: drawn past the border`).toBeGreaterThanOrEqual(0);
    });
  }

  it.skipIf(!dragonPresent)('in the 2K face-cam scene the face cam covers the right edge: "right_edge" says it stops beside the face cam and never claims the edge', { timeout: 120_000 }, async () => {
    const { host } = await onScene2k(NONE);
    const a = move(host, { field: 'place', name: 'right_edge' });
    expect(a.outcome, a.reason).toBe('accepted');
    expect(a.reason).toMatch(/beside the facecam/);
    expect(a.reason).toMatch(/cannot reach the right edge/);
  });
});

describe('slice A (c): "a little right" is a few steps, "all the way right" goes to the border', () => {
  for (const side of ['left', 'right'] as const) {
    it.skipIf(!dragonPresent)(`"step_side ${side}" moves a little to the ${side} and stops, nowhere near the wall`, { timeout: 120_000 }, async () => {
      const { host, e } = await onScene2k(NONE, HIGH_FACECAM);
      const f = host.v2Frame!, walk = f.walk!.x, width = walk[1] - walk[0];
      const x0 = e.state.x;
      const [a] = row(host, 'step_side', side);
      expect(a!.outcome, a!.reason).toBe('accepted');
      runUntil(host, settled(host));
      const moved = (e.state.x - x0) * (side === 'right' ? 1 : -1);
      expect(moved, `moved ${moved.toFixed(3)} m of a ${width.toFixed(2)} m floor`).toBeGreaterThan(0.05 * width);
      expect(moved, `moved ${moved.toFixed(3)} m of a ${width.toFixed(2)} m floor: more than a few steps`).toBeLessThan(0.2 * width);
    });
  }

  it.skipIf(!dragonPresent)('at the wall, "step_side left" goes no further than the end of the floor and says so (or is refused with why)', { timeout: 120_000 }, async () => {
    const { host, e } = await onScene2k(NONE, HIGH_FACECAM);
    move(host, { field: 'place', name: 'left_edge' }); runUntil(host, settled(host));
        const x0 = e.state.x, [a] = row(host, 'step_side', 'left');
    if (a!.outcome === 'accepted') { expect(a!.reason).toMatch(/stops where the floor ends/); runUntil(host, settled(host)); const end = host.v2Frame!.walk!.x[0]; expect(e.state.x - end, `${(e.state.x - end).toFixed(3)} m from the floor's end`).toBeLessThan(0.1); expect(e.state.x).toBeLessThanOrEqual(x0 + 1e-6); }
    else expect(a!.reason).toMatch(/no room to step to the left/);
  });

  it('the book has one row for a little to the side and one for all the way, and they say which', () => {
    const step = SKILL_BOOK.rows.find((r) => r.name === 'step_side'), edge = SKILL_BOOK.rows.find((r) => r.name === 'go_edge');
    expect(step?.does).toMatch(/a little/);
    expect(edge?.does).toMatch(/all the way/);
  });
});
