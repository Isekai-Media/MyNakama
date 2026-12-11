// A fake OBS scene (a face-cam source
// marked perch, a box marked X) handed to the stage the way slice B hands it (`setMarkedSources`), the D3 dragon (a
// flier) and the fox (a ground body) on the OBS environment's stage, driven by the same skill lines a brain writes.
// Every frame of every move is checked against the marked rectangles: the body's bones, projected through the frame,
// are never drawn inside the box, and never inside the face cam (only ever on top of it).
import { describe, expect, it } from 'vitest';
import { dragonPresent, say, settled, stage, watch } from './marksV2.testkit.ts';

describe('the OBS marks on a v2 stage: obstacles around, never over; the perch is back', () => {
  it.skipIf(!dragonPresent)('the scene list names the X-marked box and the perch-marked face cam (replacing the hand-drawn one); cleared, the hand-drawn one is back', async () => {
    const { host } = await stage('dragon');
    host.setFacecamRect({ x: 1408, y: 778, w: 480, h: 270 }, { w: 1920, h: 1080 });
    const reg = host.moveRegistry();
    const scene = reg.scene.map((t) => `${t.name}:${t.kind}:${t.lands}`);
    expect(scene).toEqual(['floor:floor:true', 'left_wall:wall:false', 'right_wall:wall:false', 'alert_box:obstacle:false', 'face_cam:perch:true']);
    expect(reg.scene.find((t) => t.name === 'alert_box')!.is).toBe('an OBS source it goes around, never over (centre third, bottom)'); // its middle (640 of 1920) is on the thirds' line
    expect(reg.scene.find((t) => t.name === 'face_cam')!.is).toBe('an OBS source it can fly up to and sit on top of (right third, bottom)');
    for (const t of [...reg.scene, ...reg.places].filter((t) => t.name === 'alert_box' || t.name === 'face_cam')) expect((t.is ?? '').length, t.name).toBeLessThanOrEqual(80); // the daemon's cap on a description
    expect(reg.places.map((p) => p.name)).toContain('face_cam');
    expect(reg.places.find((p) => p.name === 'face_cam')!.holds).toBe('lands');
    host.setMarkedSources({ scene: '', canvas: { w: 0, h: 0 }, marked: [] }); // OBS unreachable
    expect(host.moveRegistry().scene.map((t) => t.name)).toEqual(['floor', 'left_wall', 'right_wall', 'facecam', 'facecam_top']); // the face cam's own top (a no-movement zone's perch)
    expect(host.moveRegistry().places.map((p) => p.name)).not.toContain('face_cam');
  });

  it.skipIf(!dragonPresent)('the dragon, sent to a place past the box, flies over its top and lands beyond it; never drawn over it', { timeout: 180_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    const marks = host.markedFloor()!, [left, right] = marks.segments;
    expect(marks.blocked.map((b) => b.name)).toEqual(['alert_box', 'face_cam']);
    const life = watch(host, skeleton, () => false, 20); // its own life first: it keeps to its stretch of floor
    expect(life.box).toBe(0);
    expect(e.state.x).toBeGreaterThanOrEqual(right!.x[0] - 1e-6);
    const answers = say(host, 'SKILL go_edge left');
    expect(answers.map((a) => [a.outcome, a.reason]).join(' / ')).toBe('accepted,flies to the left edge, over what is in the way');
    const w = watch(host, skeleton, settled(host));
    expect(w.box).toBe(0); // not one bone inside the box on any frame
    expect(w.maxHeight).toBeGreaterThan(0.3); // it went over, not through
    expect(e.height).toBe(0);
    expect(e.state.x).toBeLessThan(left!.x[1]); // on the far side of the box
    expect(host.moveState()?.zone).toBe('left_edge');
  });

  it.skipIf(!dragonPresent)('"go to the face cam": the dragon flies up, lands on its top and sits; then leaves it the way it came, by the air', { timeout: 180_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    const marks = host.markedFloor()!, cam = marks.perches[0]!;
    const answers = say(host, 'SKILL go_perch face_cam');
    expect(answers.map((a) => [a.outcome, a.reason]).join(' / ')).toBe('accepted,flies up to the top of the face cam and sits on it');
    const up = watch(host, skeleton, () => !e.going && e.state.clip === 'sit' && !e.state.queue.length);
    const stand = marks.perchStand(cam, e.state.z)!;
    expect(up.box).toBe(0);
    expect(up.camBelowTop).toBe(0); // never in the face cam's picture
    expect(e.height).toBeCloseTo(stand.y, 3); // on its top (to the tenth of a millimetre)
    expect(e.state.x).toBeGreaterThanOrEqual(stand.run[0] - 1e-6);
    expect(e.state.x).toBeLessThanOrEqual(stand.run[1] + 1e-6);
    expect(e.state.clip).toBe('sit');
    expect(host.moveState()?.zone).toBe('face_cam');
    expect(host.v2Region!.x).toEqual(stand.run); // its life, given back, keeps to the top
    expect(say(host, 'SKILL go_perch face_cam').map((a) => a.reason)).toEqual(['already holds until told']); // the lane's own answer to the place it holds
    // Down again, to the left edge past the box: up off the top, over the box, down.
    expect(say(host, 'SKILL go_edge left').map((a) => a.outcome)).toEqual(['accepted']);
    const down = watch(host, skeleton, settled(host));
    expect(down.box).toBe(0);
    expect(down.camBelowTop).toBe(0);
    expect(e.height).toBe(0);
    expect(host.moveState()?.zone).toBe('left_edge');
  });

  it('a ground body (the fox) is refused a place past the box, by its name; its life never crosses it', { timeout: 180_000 }, async () => {
    const { host, e, skeleton } = await stage('fox');
    const marks = host.markedFloor()!;
    const side = e.state.x > marks.blocked[0]!.span[1] ? 'left' : 'right';
    const reg = host.moveRegistry();
    // It does not fly, but it jumps (its package's jump): the face cam's top is a place for it.
    expect(reg.places.find((p) => p.name === 'face_cam')?.is).toBe('the top of that OBS source: it jumps up on to it and sits');
    const answer = say(host, `SKILL go_edge ${side}`)[0]!;
    if (side === 'left') expect(answer).toMatchObject({ outcome: 'refused', reason: 'the alert box is in the way, and it does not fly' });
    const life = watch(host, skeleton, () => false, 30);
    expect(life.box).toBe(0);
    expect(life.camBelowTop).toBe(0);
  });
});
