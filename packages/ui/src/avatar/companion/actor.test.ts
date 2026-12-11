import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CompanionActor, rootRise, turnLayerFor } from './actor.ts';
import { CompanionMachine, headingForYaw, seededRandom } from './machine.ts';
import type { CompanionData } from './behaviour.ts';

// A real three.js mixer on bare Object3Ds (no WebGL), shaped like a glTF prop: the scene root (which the
// actor places) holds a `bone` the clips animate. The base loop holds x = 0; the fidget rises x = sin(pi t/T)
// and comes back; the walk sways x = 0.05 sin(2 pi t/T): every clip starts and ends on the base pose.
const FPS = 60;
const WALK_CYCLE = 2 / 3;
function track(duration: number, f: (t: number) => number): THREE.VectorKeyframeTrack {
  const times: number[] = [], values: number[] = [];
  for (let k = 0; k <= Math.round(duration * 30); k++) { const t = Math.min(duration, k / 30); times.push(t); values.push(f(t), 0, 0); }
  return new THREE.VectorKeyframeTrack('bone.position', times, values);
}
const clip = (name: string, duration: number, f: (t: number) => number) => new THREE.AnimationClip(name, duration, [track(duration, f)]);

const fades = { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 };
const data = (walk = false): CompanionData => ({
  id: 'fixture', baseLoop: 'stand', owns: {},
  speeds: { walk: { groundSpeedUnitsPerSecond: 0.24, strideUnits: 0.16 } },
  behaviour: {
    version: 1, fidgets: [{ clip: 'tilt', weight: 1 }], gapSeconds: [8, 8], fades, interrupts: { follow: 'tilt' }, interruptQueue: 1,
    ...(walk ? { walk: { clip: 'walk', weight: 1000, distance: [0.3, 0.5] as [number, number], bounds: { x: [-0.6, 0.6] as [number, number], z: [-0.6, 0.6] as [number, number] }, forward: '+z' as const, turnDegPerSecond: 120, settleFacing: true, fades: { start: 0.3, stop: 0.3 } } } : {}),
  },
});

function rig(walk = false) {
  const scene = new THREE.Object3D();
  const bone = new THREE.Object3D();
  bone.name = 'bone';
  scene.add(bone);
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.6))); // a body to frame
  scene.position.set(1, 0, 2); // the anchor: where the prop was placed
  const clips = [clip('stand', 4, () => 0), clip('tilt', 4, (t) => Math.sin((Math.PI * t) / 4)), clip('walk', WALK_CYCLE, (t) => 0.05 * Math.sin((2 * Math.PI * t) / WALK_CYCLE))];
  const mixer = new THREE.AnimationMixer(scene);
  const machine = new CompanionMachine(data(walk), new Map(clips.map((c) => [c.name, c.duration] as const)), seededRandom(4), { heading: headingForYaw(scene.rotation.y) });
  const actor = new CompanionActor(mixer, new Map(clips.map((c) => [c.name, c] as const)), machine, () => undefined,
    walk ? { object: scene, forward: '+z', bounds: { x: [-0.6, 0.6], z: [-0.6, 0.6] } } : null);
  return { scene, bone, actor, machine };
}

describe('CompanionActor on a real AnimationMixer', () => {
  it('no hard cut: the pose never jumps between frames, through a fidget, a same-clip cut-in mid-fidget and the return', () => {
    const { bone, actor, machine } = rig();
    const xs: number[] = [];
    const modes: string[] = [];
    for (let f = 0; f < 20 * FPS; f++) {
      if (f === 10 * FPS) expect(actor.interrupt('follow').outcome).toBe('playing'); // the fidget is at its peak (x = 1)
      actor.update(1 / FPS);
      xs.push(bone.position.x);
      modes.push(machine.state.mode);
    }
    expect(modes[9 * FPS]).toBe('fidget');
    expect(modes[11 * FPS]).toBe('interrupt');
    expect(modes[19 * FPS]).toBe('base');
    expect(Math.max(...xs.slice(9 * FPS, 10 * FPS))).toBeGreaterThan(0.9);
    const worst = Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i]!)));
    // The clip's own steepest step is pi/4/60 ~ 0.013 per frame; a restart without a crossfade would jump ~1.
    expect(worst).toBeLessThan(0.08);
    expect(xs.at(-1)).toBeCloseTo(0, 5);
  });

  it('the same-clip ruling on a real mixer: a queued same-clip interrupt replays the whole clip, crossfading into itself', () => {
    const { bone, actor, machine } = rig();
    const xs: number[] = [];
    const clips: string[] = [];
    for (let f = 0; f < 12 * FPS; f++) {
      if (f === 1 * FPS) expect(actor.interrupt('follow').outcome).toBe('playing'); // standing: cuts in at 1 s
      if (f === 2 * FPS) expect(actor.interrupt('follow').outcome).toBe('queued'); // same clip: plays twice (the ruling)
      actor.update(1 / FPS);
      xs.push(bone.position.x);
      clips.push(`${machine.state.mode}:${machine.state.clip}`);
    }
    expect(clips[3 * FPS]).toBe('interrupt:tilt');
    expect(clips[7 * FPS]).toBe('interrupt:tilt'); // the second play, on the twin action
    expect(clips[10 * FPS]).toBe('base:stand');
    // The tilt rises to x = 1 at its middle: both plays reach the peak, so the second is the whole clip again.
    expect(Math.max(...xs.slice(2 * FPS, 4 * FPS))).toBeGreaterThan(0.9);
    expect(Math.max(...xs.slice(6 * FPS, 8 * FPS))).toBeGreaterThan(0.9);
    expect(xs[5 * FPS]!).toBeLessThan(0.2); // back near the seam pose between them
    const worst = Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i]!)));
    expect(worst).toBeLessThan(0.08); // no hard cut into itself
  });

  it('slice 3: it reads the lift from take_off, flies inside the flight frame with no jump in height, and lands back on the ground', () => {
    // The body rides on the bone the clips lift (like D3's mesh on its Root): take_off raises it 0.5, land brings it down.
    const scene = new THREE.Object3D(), bone = new THREE.Object3D();
    bone.name = 'bone';
    scene.add(bone);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.6));
    bone.add(body);
    scene.position.set(1, 0, 2);
    const s = (u: number) => u * u * (3 - 2 * u);
    const lifted = (name: string, d: number, y: (t: number) => number, x: (t: number) => number = () => 0) => {
      const times: number[] = [], values: number[] = [];
      for (let k = 0; k <= Math.round(d * 30); k++) { const t = Math.min(d, k / 30); times.push(t); values.push(x(t), y(t), 0); }
      return new THREE.AnimationClip(name, d, [new THREE.VectorKeyframeTrack('bone.position', times, values)]);
    };
    // The fidget stays in place, as every promoted clip must (Promote refuses travel over half a hip height): the frame
    // covers the walk and the flight, not a fidget that slides the body a whole unit sideways (rig()'s tilt, kept there
    // for the pose-jump test). Lateral homing lands where such a fidget would have left the frame.
    const clips = [
      clip('stand', 4, () => 0), clip('tilt', 4, (t) => 0.05 * Math.sin((Math.PI * t) / 4)),
      lifted('stand_to_hover', 1.5, (t) => 0.5 * s(t / 1.5)), lifted('hover', 3, (t) => 0.5 + 0.02 * Math.sin((2 * Math.PI * t) / 3)),
      lifted('fly', 0.5, () => 0.5, (t) => 0.03 * Math.sin((2 * Math.PI * t) / 0.5)), lifted('hover_to_stand', 1.2, (t) => 0.5 * (1 - s(t / 1.2))),
    ];
    const flight = {
      clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand', fly: 'fly' }, rootBone: 'bone', weight: 1000, airSeconds: [8, 8] as [number, number],
      hoverSeconds: [1, 1] as [number, number], legDistance: [0.3, 0.6] as [number, number],
      bounds: { x: [-1, 1] as [number, number], y: [0.3, 1] as [number, number], z: [-0.6, 0.6] as [number, number] },
      landBounds: { x: [-0.6, 0.6] as [number, number], z: [-0.6, 0.6] as [number, number] },
      climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true, fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
    };
    const d: CompanionData = { ...data(), speeds: { fly: { groundSpeedUnitsPerSecond: 0.6 } }, behaviour: { ...data().behaviour, flight } };
    const byName = new Map(clips.map((c) => [c.name, c] as const));
    const lift = rootRise(byName.get('stand_to_hover'), 'bone');
    expect(lift).toBeCloseTo(0.5, 9); // read from the clip, never a constant
    expect(rootRise(byName.get('hover_to_stand'), 'bone')).toBeCloseTo(-0.5, 9);
    const mixer = new THREE.AnimationMixer(scene);
    const machine = new CompanionMachine(d, new Map(clips.map((c) => [c.name, c.duration] as const)), seededRandom(4), { heading: 0, lift });
    const actor = new CompanionActor(mixer, byName, machine, () => undefined, { object: scene, forward: '+z', bounds: null });
    expect(bone.position.y).toBeCloseTo(0, 9); // measuring the hover pose for the frame left the base pose in place
    const frame = actor.frameBox()!;
    const anchor = new THREE.Vector3(1, 0, 2);
    expect(frame.min.x).toBeLessThanOrEqual(anchor.x - 1);
    expect(frame.max.x).toBeGreaterThanOrEqual(anchor.x + 1);
    const heights: number[] = [], modes = new Set<string>();
    let grounded = 0;
    let worst = 0;
    for (let f = 0; f < 60 * FPS; f++) {
      actor.update(1 / FPS);
      modes.add(machine.state.mode);
      const h = scene.position.y - anchor.y + bone.position.y; // the body's height: engine offset + the clip's lift
      if (heights.length) worst = Math.max(worst, Math.abs(h - heights.at(-1)!));
      heights.push(h);
      if (['base', 'fidget', 'interrupt'].includes(machine.state.mode)) { grounded = Math.max(grounded, Math.abs(h)); }
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene, true);
      expect(frame.containsBox(box), `frame ${f} (${machine.state.mode})`).toBe(true); // never leaves the overlay's frame
    }
    expect([...modes]).toEqual(expect.arrayContaining(['takeoff', 'hover', 'fly', 'land', 'base']));
    expect(Math.max(...heights)).toBeGreaterThan(0.45);
    expect(worst).toBeLessThan(0.02); // no jump in height: the steepest clip step is ~0.008 per frame
    expect(grounded).toBeLessThan(1e-6); // every frame on the ground, before and after each flight, stands at height 0
  });

  it('slice 2: the object walks from its anchor, inside the bounds, facing its travel, with no pose jump, and turns back', () => {
    const { scene, bone, actor, machine } = rig(true);
    const anchor = new THREE.Vector3(1, 0, 2);
    const poses: number[] = [], steps: number[] = [], spots: THREE.Vector3[] = [];
    let walked = false, facedTravel = true;
    for (let f = 0; f < 30 * FPS; f++) {
      const before = scene.position.clone();
      actor.update(1 / FPS);
      poses.push(bone.position.x);
      spots.push(scene.position.clone());
      const moved = scene.position.clone().sub(before);
      steps.push(moved.length());
      if (machine.state.walking && moved.length() > 1e-4) {
        walked = true;
        // Facing the travel: the model's forward (+z) rotated by the yaw is the direction it moves.
        const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), scene.rotation.y);
        if (forward.dot(moved.clone().normalize()) < 0.999) facedTravel = false;
      }
    }
    expect(walked).toBe(true);
    expect(facedTravel).toBe(true);
    for (const p of spots) {
      expect(p.x - anchor.x).toBeGreaterThanOrEqual(-0.6 - 1e-9);
      expect(p.x - anchor.x).toBeLessThanOrEqual(0.6 + 1e-9);
      expect(p.z - anchor.z).toBeGreaterThanOrEqual(-0.6 - 1e-9);
      expect(p.z - anchor.z).toBeLessThanOrEqual(0.6 + 1e-9);
    }
    // Travel never outruns the gait: at most 0.24 u/s, i.e. 0.004 u per frame.
    expect(Math.max(...steps)).toBeLessThanOrEqual(0.24 / FPS + 1e-9);
    const worst = Math.max(...poses.slice(1).map((x, i) => Math.abs(x - poses[i]!)));
    // Worst step 0.025: the crossfade INTO the fixture fidget (its weight ramps up while the steep-starting
    // fixture clip rises: 0.013 + 0.012 per frame), not the walk. A hard cut mid-fidget would jump up to 1; the walk's seams are checked in machine.test.
    expect(worst).toBeLessThan(0.03);
    expect(scene.rotation.y).toBeCloseTo(0, 6); // settled back to the anchor's facing
    expect(actor.frameBox()!.min.x).toBeLessThanOrEqual(anchor.x - 0.6);
    expect(actor.frameBox()!.max.x).toBeGreaterThanOrEqual(anchor.x + 0.6);
  });
});

// ---- the turn layer on a real mixer ----
// A small skeleton with the bone names the data gives: Root → Spine1 → Spine2 → Neck1 → Neck2 → Head, Root → Tail1..4.
// The clips animate Root (position, and the lift in the air) and sway Spine1 (a rotation track); Head and the tail have no
// track at all, so a layer that never took itself off would pile up there.
describe('the turn layer on a real AnimationMixer', () => {
  const TURN = {
    layer: true, easeSeconds: 0.25,
    lean: { gain: 8, groundFraction: 0.5, maxGroundDeg: 8, groundBones: { Spine1: 0.5, Spine2: 0.5 }, airBones: { Root: 1 } },
    pitch: { degPerUnitPerSecond: 50, maxDeg: 12, bones: { Root: 1 } },
    head: { leadSeconds: 0.3, maxDeg: 30, bones: { Neck1: 0.3, Neck2: 0.3, Head: 0.4 } },
    spine: { leadSeconds: 0.15, maxDeg: 12, bones: { Spine1: 0.4, Spine2: 0.6 } },
    tail: { trailSeconds: 0.25, frequencyHz: 1.2, dampingRatio: 0.35, maxDeg: 35, bones: { Tail1: 0.2, Tail2: 0.25, Tail3: 0.25, Tail4: 0.3 } },
    steering: { turnDegPerSecond: 90, turnAccelDegPerSecond2: 240, minRadius: 0.15 },
  };
  function skeleton() {
    const scene = new THREE.Object3D(), bones = new Map<string, THREE.Object3D>();
    const add = (name: string, parent: THREE.Object3D, at: [number, number, number]) => { const b = new THREE.Object3D(); b.name = name; b.position.set(...at); parent.add(b); bones.set(name, b); return b; };
    const root = add('Root', scene, [0, 0.27, 0]);
    const s2 = add('Spine2', add('Spine1', root, [0, 0, 0.1]), [0, 0, 0.12]);
    add('Head', add('Neck2', add('Neck1', s2, [0, 0.08, 0.06]), [0, 0.08, 0]), [0, 0.08, 0]);
    let t = root;
    for (const n of ['Tail1', 'Tail2', 'Tail3', 'Tail4']) t = add(n, t, [0, 0, -0.1]);
    scene.position.set(1, 0, 2);
    return { scene, bones };
  }
  const sway = (name: string, d: number) => {
    const times: number[] = [], values: number[] = [];
    for (let k = 0; k <= Math.round(d * 30); k++) {
      const t = k / 30, q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.05 * Math.sin((2 * Math.PI * t) / d));
      times.push(t);
      values.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.AnimationClip(name, d, [new THREE.QuaternionKeyframeTrack('Spine1.quaternion', times, values), new THREE.VectorKeyframeTrack('Root.position', [0, d], [0, 0.27, 0, 0, 0.27, 0])]);
  };
  const groundClips = [sway('stand', 4), sway('tilt', 4), sway('walk', WALK_CYCLE)];
  const groundData = (turning: object | undefined, demo = true): CompanionData => {
    const d = data(true);
    const t = turning ? { turning: { ...turning, ...(demo ? { demo: { path: 'figure8' as const, radius: 0.22 } } : {}) } } : {};
    return { ...d, metresPerUnit: 0.7117, behaviour: { ...d.behaviour, ...t } as CompanionData['behaviour'] };
  };
  function groundRig(turning: object | undefined, demo = true) {
    const { scene, bones } = skeleton();
    const d = groundData(turning, demo);
    const machine = new CompanionMachine(d, new Map(groundClips.map((c) => [c.name, c.duration] as const)), seededRandom(4), { heading: 0 });
    const body = { object: scene, forward: '+z' as const, bounds: d.behaviour.walk!.bounds };
    const actor = new CompanionActor(new THREE.AnimationMixer(scene), new Map(groundClips.map((c) => [c.name, c] as const)), machine, () => undefined, body, turnLayerFor(d, scene, '+z'));
    return { scene, bones, actor, machine };
  }
  const quats = (bones: Map<string, THREE.Object3D>) => [...bones.values()].map((b) => b.quaternion.toArray().join(','));

  it('layer off (the toggle): every bone, every frame, exactly as with no turning block at all; the demo path still runs', () => {
    // The same seeded life on both sides (no demo): one with no turning block, one with the block and the layer off.
    const none = groundRig(undefined), off = groundRig({ ...TURN, layer: false }, false), demo = groundRig({ ...TURN, layer: false });
    expect(demo.machine.demoUnavailable).toBeNull();
    for (let f = 0; f < 20 * FPS; f++) {
      none.actor.update(1 / FPS);
      off.actor.update(1 / FPS);
      demo.actor.update(1 / FPS);
      expect(quats(off.bones)).toEqual(quats(none.bones));
      expect(off.actor.turnPose).toBeNull();
      expect(demo.actor.turnPose).toBeNull();
    }
    expect(demo.machine.state.mode).toBe('demo'); // the demo path is separate from the layer: off-vs-on walks the same path
  });

  it('a ground clip, walking the figure-eight: head, spine and tail turn with each lobe, the body leans, the clip sway stays under it, nothing piles up, no jump', () => {
    const on = groundRig(TURN), off = groundRig({ ...TURN, layer: false });
    const head = on.bones.get('Head')!, tail = on.bones.get('Tail4')!, spine1 = on.bones.get('Spine1')!;
    const rest = head.quaternion.clone();
    const signs = new Set<number>();
    let worstHead = 0, prevHead = head.quaternion.clone(), leaned = 0;
    for (let f = 0; f < 30 * FPS; f++) {
      on.actor.update(1 / FPS);
      off.actor.update(1 / FPS);
      const p = on.actor.turnPose!;
      // Head has no track: its rotation is the rest pose plus exactly this frame's layer and follow-through (no accumulation;
      // the follow-through carries the head on at each lobe's reversal, followThrough.ts).
      const ft = on.actor.followThroughPose!, share = TURN.head.bones.Head;
      // The rig turns about model axes through the head's pivot (conjugated by its parents): the angle's size is invariant.
      const layered = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), share * (p.headYaw + ft.headYaw))
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -share * ft.headPitch));
      expect(head.quaternion.angleTo(rest)).toBeCloseTo(layered.angleTo(new THREE.Quaternion()), 6);
      worstHead = Math.max(worstHead, head.quaternion.angleTo(prevHead));
      prevHead = head.quaternion.clone();
      if (f > 3 * FPS && Math.abs(p.headYaw) > (5 * Math.PI) / 180) signs.add(Math.sign(p.headYaw));
      if (Math.abs(p.roll) > (2 * Math.PI) / 180) leaned++;
      // Spine1 is animated: under the layer it is still the clip's sway (as with the layer off), turned on top by its shares.
      expect(spine1.quaternion.angleTo(off.bones.get('Spine1')!.quaternion)).toBeLessThanOrEqual(Math.abs(p.roll * 0.5) + Math.abs(p.spineYaw * 0.4) + 1e-6);
    }
    expect([...signs].sort()).toEqual([-1, 1]); // into each lobe of the eight, both ways
    expect(leaned).toBeGreaterThan(10 * FPS);
    expect(worstHead).toBeLessThan((1.5 * Math.PI) / 180); // eased: no hard cut
    expect(tail.quaternion.equals(off.bones.get('Tail4')!.quaternion)).toBe(false);
  });

  it('a flight clip: climbing in the air pitches the bone that carries the lift (Root), the air factor is 1, and back on the ground the layer adds nothing', () => {
    const { scene, bones } = skeleton();
    const root = bones.get('Root')!;
    const lifted = (name: string, d: number, y: (t: number) => number) => {
      const times: number[] = [], values: number[] = [];
      for (let k = 0; k <= Math.round(d * 30); k++) { const t = Math.min(d, k / 30); times.push(t); values.push(0, 0.27 + y(t), 0); }
      return new THREE.AnimationClip(name, d, [new THREE.VectorKeyframeTrack('Root.position', times, values)]);
    };
    const s = (u: number) => u * u * (3 - 2 * u);
    const clips = [lifted('stand', 4, () => 0), lifted('tilt', 4, () => 0), lifted('stand_to_hover', 1.5, (t) => 0.5 * s(t / 1.5)), lifted('hover', 3, () => 0.5), lifted('hover_to_stand', 1.2, (t) => 0.5 * (1 - s(t / 1.2)))];
    const flight = {
      clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand' }, rootBone: 'Root', weight: 1000, airSeconds: [12, 12] as [number, number], hoverSeconds: [1, 1] as [number, number],
      legDistance: [0.3, 0.6] as [number, number], bounds: { x: [-1, 1] as [number, number], y: [0.3, 1] as [number, number], z: [-0.6, 0.6] as [number, number] },
      landBounds: { x: [-0.6, 0.6] as [number, number], z: [-0.6, 0.6] as [number, number] }, climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true,
      fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
    };
    const d: CompanionData = { ...data(), metresPerUnit: 0.7117, behaviour: { ...data().behaviour, flight, turning: TURN } };
    const byName = new Map(clips.map((c) => [c.name, c] as const));
    const machine = new CompanionMachine(d, new Map(clips.map((c) => [c.name, c.duration] as const)), seededRandom(4), { heading: 0, lift: rootRise(byName.get('stand_to_hover'), 'Root') });
    expect(machine.flightHoverOnly).toBe('no fly clip named'); // hover only: it climbs and descends in place
    const actor = new CompanionActor(new THREE.AnimationMixer(scene), byName, machine, () => undefined, { object: scene, forward: '+z', bounds: null }, turnLayerFor(d, scene, '+z'));
    let pitched = 0, worst = 0, prev = root.quaternion.clone(), flew = false;
    for (let f = 0; f < 40 * FPS; f++) {
      actor.update(1 / FPS);
      const p = actor.turnPose!;
      if (machine.state.flying) flew = true;
      if (machine.state.mode === 'hover' && Math.abs(p.pitch) > 1e-3) {
        pitched++;
        expect(p.air).toBeGreaterThan(0.9);
        expect(root.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.abs(p.pitch), 6); // Root has no rotation track: rest + the layer
      }
      worst = Math.max(worst, root.quaternion.angleTo(prev));
      prev = root.quaternion.clone();
    }
    expect(flew).toBe(true);
    expect(pitched).toBeGreaterThan(FPS);
    expect(worst).toBeLessThan((1 * Math.PI) / 180); // eased: a cut would jump the whole ~10 deg pitch
    expect(machine.state.flying).toBe(false);
    expect(root.quaternion.angleTo(new THREE.Quaternion())).toBe(0); // on the ground again, the layer adds nothing
  });
});
