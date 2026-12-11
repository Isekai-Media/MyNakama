// Turning: steering and the procedural turn layer, headless: the pure layer, the
// steering along the scripted demo paths on the state machine, and the rig on D3's real skeleton (read from prop.glb).
import { describe, it, expect } from 'vitest';
import { readCompanion, validateTurning, type TurningSpec } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';
import { TurnLayer, type TurnPose, type TurnSample } from './turnLayer.ts';
import { PathSteer, demoPath, minTurnRadius } from '../steering.ts';

const FPS = 60;
const DEG = Math.PI / 180;
const M_PER_UNIT = 0.7116931206594251; // D3's size.scaleMPerUnit
const G = 9.81 / M_PER_UNIT;
export const TURNING: TurningSpec = {
  layer: true, easeSeconds: 0.25,
  lean: { gain: 8, groundFraction: 0.5, maxGroundDeg: 8, groundBones: { Spine1: 0.5, Spine2: 0.5 }, airBones: { Root: 1 } },
  pitch: { degPerUnitPerSecond: 50, maxDeg: 12, bones: { Root: 1 } },
  head: { leadSeconds: 0.3, maxDeg: 30, bones: { Neck1: 0.3, Neck2: 0.3, Head: 0.4 } },
  spine: { leadSeconds: 0.15, maxDeg: 12, bones: { Spine1: 0.4, Spine2: 0.6 } },
  tail: { trailSeconds: 0.25, frequencyHz: 1.2, dampingRatio: 0.35, maxDeg: 35, bones: { Tail1: 0.2, Tail2: 0.25, Tail3: 0.25, Tail4: 0.3 } },
  steering: { turnDegPerSecond: 90, turnAccelDegPerSecond2: 240, minRadius: 0.15 },
};
const V = 0.2426; // D3's promoted walk speed (speeds.walk_forward)

/** Samples of a body going straight for `straight` s, then round a circle of radius r (dir +1: heading grows), then straight again. */
function course(o: { v: number; r: number; dir?: number; straight?: number; turn: number; after?: number; airborne?: boolean; vy?: number }): TurnSample[] {
  const dt = 1 / FPS, out: TurnSample[] = [], dir = o.dir ?? 1, omega = (dir * o.v) / o.r;
  let x = 0, z = 0, h = 0, y = 0;
  const n = Math.round(((o.straight ?? 1) + o.turn + (o.after ?? 0)) * FPS);
  for (let i = 0; i <= n; i++) {
    const t = i * dt, turning = t > (o.straight ?? 1) && t <= (o.straight ?? 1) + o.turn;
    const w = turning ? omega : 0;
    out.push({ dt, x, z, y, heading: h, headingAhead: h + w * TURNING.head.leadSeconds, airborne: !!o.airborne });
    h += w * dt;
    x += Math.sin(h) * o.v * dt;
    z += Math.cos(h) * o.v * dt;
    y += (o.vy ?? 0) * dt;
  }
  return out;
}
const play = (samples: TurnSample[], spec = TURNING) => { const l = new TurnLayer(spec, G); return samples.map((s) => ({ ...l.update(s) })); };
const CHANNELS = ['roll', 'pitch', 'headYaw', 'spineYaw', 'tailYaw'] as const;

describe('turning data', () => {
  it('accepts the fixture block, and refuses a bad one with every reason', () => {
    expect(validateTurning(TURNING)).toEqual([]);
    const bad = validateTurning({ layer: 'on', easeSeconds: 0, lean: { gain: 0 }, pitch: {}, head: { bones: { Head: 2 } }, spine: null, tail: { frequencyHz: 99 }, steering: { minRadius: 0 }, demo: { path: 'square', radius: 1 } });
    for (const word of ['layer', 'easeSeconds', 'lean', 'pitch', 'head', 'spine', 'tail', 'steering', 'demo']) expect(bad.some((e) => e.includes(`turning.${word}`)), word).toBe(true);
  });
});

describe('the turn layer (pure)', () => {
  it('straight level travel adds exactly zero, on the ground and in the air, and so does standing still', () => {
    for (const airborne of [false, true]) {
      const poses = play(course({ v: V, r: 1, straight: 10, turn: 0, airborne }));
      for (const p of poses) for (const c of CHANNELS) expect(p[c]).toBe(0);
    }
    for (const p of play(course({ v: 0, r: 1, straight: 5, turn: 0 }))) for (const c of CHANNELS) expect(p[c]).toBe(0);
  });

  it('a circle gives a steady lean into the turn (atan(gain v omega / g) x groundFraction), mirrored the other way, and settles back to exactly zero', () => {
    const r = 0.22, expected = TURNING.lean.groundFraction * Math.atan((TURNING.lean.gain * V * V) / r / G);
    const left = play(course({ v: V, r, turn: 8, after: 6 })), right = play(course({ v: V, r, dir: -1, turn: 8, after: 6 }));
    const steady = left.slice(4 * FPS, 9 * FPS).map((p) => p.roll);
    expect(Math.min(...steady)).toBeCloseTo(expected, 4);
    expect(Math.max(...steady)).toBeCloseTo(expected, 4);
    expect(expected / DEG).toBeGreaterThan(3); // visible: ~4.4 deg for D3 walking a 0.22 u circle
    for (let i = 0; i < left.length; i++) for (const c of CHANNELS) expect(right[i]![c]).toBeCloseTo(-left[i]![c], 12);
    // Into the turn: the lean, the head and the spine go with omega; the tail trails against it.
    const mid = left[6 * FPS]!;
    expect(mid.roll).toBeGreaterThan(0);
    expect(mid.headYaw).toBeGreaterThan(0);
    expect(mid.spineYaw).toBeGreaterThan(0);
    expect(mid.tailYaw).toBeLessThan(0);
    expect(mid.headYaw).toBeCloseTo((V / r) * TURNING.head.leadSeconds, 3);
    expect(mid.pitch).toBe(0); // no pitch on the ground
    for (const c of CHANNELS) expect(left.at(-1)![c]).toBe(0); // straight again: back to exactly zero
  });

  // Round 9 slice B1b (ruled 2026-10-28): in the air the roll needs an air feel (`turning.air`). Its cap is what the air
  // body is measured leaned to (`airCaps`); without one the body is measured unleaned, so an air turn does not roll (before:
  // the full coordinated angle up to the lean cap, 35 deg, outside the body the solids plan with). With one, the
  // coordinated roll is held to the air cap. The ground lean is untouched.
  it('in the air: with no air feel a turn does not roll; with one the coordinated roll is held to its cap; it pitches with the climb', () => {
    const r = 0.5, v = 0.6;
    const air = play(course({ v, r, turn: 6, airborne: true })), ground = play(course({ v, r, turn: 6 }));
    expect(Math.max(...air.map((p) => Math.abs(p.roll)))).toBe(0);
    expect(ground[5 * FPS]!.roll).toBeGreaterThan(0); // the ground still leans
    expect(air[5 * FPS]!.air).toBe(1);
    const AIR = { turnBankDegPerDegPerSecond: 0.12, maxTurnBankDeg: 8, bankOutSeconds: 0.6, deadbandDegPerSecond: 8, forwardPitchDeg: 6, fullPitchUnitsPerSecond: 0.4, deadbandUnitsPerSecond: 0.05, brakePitchDeg: 3, brakeUnitsPerSecond2: 0.5 };
    const felt = new TurnLayer({ ...TURNING, air: AIR }, G), banked = course({ v, r, turn: 6, airborne: true }).map((s) => ({ ...felt.update(s) }));
    expect(banked[5 * FPS]!.roll).toBeCloseTo(Math.min(Math.atan((TURNING.lean.gain * v * v) / r / G), AIR.maxTurnBankDeg * DEG), 4);
    const climb = play(course({ v: 0.6, r: 1, straight: 4, turn: 0, airborne: true, vy: 0.15 }));
    expect(climb.at(-1)!.pitch).toBeCloseTo(0.15 * TURNING.pitch.degPerUnitPerSecond * DEG, 4);
    const dive = play(course({ v: 0.6, r: 1, straight: 4, turn: 0, airborne: true, vy: -0.15 }));
    expect(dive.at(-1)!.pitch).toBeCloseTo(-0.15 * TURNING.pitch.degPerUnitPerSecond * DEG, 4);
    expect(play(course({ v: 0.6, r: 1, straight: 4, turn: 0, vy: 0.15 })).at(-1)!.pitch).toBe(0); // only in the air
  });

  it('every gain is clamped: a violent turn and a steep climb never pass the data maxima', () => {
    const wild = [...play(course({ v: 5, r: 0.05, turn: 3, airborne: true, vy: 4 })), ...play(course({ v: 5, r: 0.05, dir: -1, turn: 3, vy: 4 }))];
    const max = (c: keyof TurnPose) => Math.max(...wild.map((p) => Math.abs(p[c])));
    // Round 9 B1b: the air half rolls nothing (no air feel here), so the most roll is the ground half's, at its clamp.
    expect(max('roll')).toBeLessThanOrEqual(TURNING.lean.maxGroundDeg * DEG + 1e-12);
    expect(max('roll')).toBeGreaterThan(TURNING.lean.maxGroundDeg * DEG * 0.99); // it reaches the clamp
    expect(max('pitch')).toBeLessThanOrEqual(TURNING.pitch.maxDeg * DEG + 1e-12);
    expect(max('headYaw')).toBeLessThanOrEqual(TURNING.head.maxDeg * DEG + 1e-12);
    expect(max('spineYaw')).toBeLessThanOrEqual(TURNING.spine.maxDeg * DEG + 1e-12);
    expect(max('tailYaw')).toBeLessThanOrEqual(TURNING.tail.maxDeg * DEG + 1e-12);
    const ground = play(course({ v: 5, r: 0.05, turn: 3 }));
    expect(Math.max(...ground.map((p) => p.roll))).toBeLessThanOrEqual(TURNING.lean.maxGroundDeg * DEG + 1e-12);
  });

  it('eased: a turn that starts and stops at once moves no channel by more than a small step per frame; the tail swings out and settles', () => {
    const poses = play(course({ v: V, r: 0.22, turn: 3, after: 6 }));
    for (const c of CHANNELS) {
      const worst = Math.max(...poses.slice(1).map((p, i) => Math.abs(p[c] - poses[i]![c])));
      expect(worst, c).toBeLessThan(2.5 * DEG); // the targets jump by up to ~16 deg at once; eased, no frame moves more than 2.5
    }
    const tail = poses.slice(4 * FPS).map((p) => p.tailYaw); // after the turn stops at 4 s
    expect(Math.max(...tail)).toBeGreaterThan(0.5 * DEG); // it overshoots past straight: the swing
    expect(tail.at(-1)).toBe(0);
  });
});

// ---- steering along the scripted demo paths, on the state machine ----
const walk = { clip: 'walk_forward', weight: 3, distance: [0.3, 0.8], bounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] }, forward: '+z', turnDegPerSecond: 90, settleFacing: true, fades: { start: 0.3, stop: 0.3 } };
const card = (demo?: TurningSpec['demo'], turning: Partial<TurningSpec> = {}) => ({
  id: 'fixture', baseLoop: 'stand_idle', clips: [], size: { scaleMPerUnit: M_PER_UNIT },
  speeds: { walk_forward: { groundSpeedUnitsPerSecond: V, strideUnits: 0.1617 } },
  behaviour: {
    version: 1, gapSeconds: [8, 20], interruptQueue: 1, fidgets: [{ clip: 'curious_tilt', weight: 2 }],
    fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 }, interrupts: { follow: 'curious_tilt' },
    walk, turning: { ...TURNING, ...turning, ...(demo ? { demo } : {}) },
  },
});
const HELD = new Map([['stand_idle', 4], ['curious_tilt', 4], ['walk_forward', 2 / 3]]);

function drive(m: CompanionMachine, seconds: number, fps = FPS) {
  const plays: Play[] = [m.start()], frames: Array<{ t: number; x: number; z: number; heading: number; mode: string }> = [];
  for (let f = 0; f < seconds * fps; f++) {
    plays.push(...m.step(1 / fps));
    const p = m.placement;
    frames.push({ t: (f + 1) / fps, x: p.x, z: p.z, heading: p.heading, mode: m.state.mode });
  }
  return { plays, frames };
}
const machineFor = (demo?: TurningSpec['demo'], turning?: Partial<TurningSpec>) => new CompanionMachine(readCompanion(card(demo, turning)).data!, HELD, seededRandom(3));

describe('steering (the demo paths)', () => {
  for (const path of ['circle', 'figure8'] as const) {
    it(`${path}: walks the path at the gait speed, the turn rate and turn acceleration capped, the radius never under the minimum, never turning on the spot, inside the bounds`, () => {
      const m = machineFor({ path, radius: 0.22 });
      expect(m.demoUnavailable).toBeNull();
      const { plays, frames } = drive(m, 60);
      expect(plays[1]).toMatchObject({ reason: 'demo', clip: 'walk_forward', loop: true, atSeam: true, fade: 0.3, at: 0 }); // on the start seam
      expect(plays.length).toBe(2); // the demo replaces the life: no fidget, no return
      const moving = frames;
      const rate = TURNING.steering.turnDegPerSecond * DEG, accel = TURNING.steering.turnAccelDegPerSecond2 * DEG;
      let prevOmega = moving[0]!.heading * FPS; // from the start heading (0) to the first frame
      const signs = new Set<number>();
      for (let i = 1; i < moving.length; i++) {
        const a = moving[i - 1]!, b = moving[i]!;
        const v = Math.hypot(b.x - a.x, b.z - a.z) * FPS, omega = (b.heading - a.heading) * FPS;
        expect(Math.abs(omega)).toBeLessThanOrEqual(rate + 1e-9);
        expect(Math.abs(omega - prevOmega)).toBeLessThanOrEqual(accel / FPS + 1e-6);
        if (Math.abs(omega) > 1e-9) {
          expect(v, `turning at ${b.t.toFixed(2)} s while still`).toBeGreaterThan(0);
          expect(v / Math.abs(omega)).toBeGreaterThanOrEqual(minTurnRadius(TURNING.steering, v) - 2e-3);
        }
        if (b.t > 2) { expect(v).toBeCloseTo(V, 3); if (Math.abs(omega) > 0.3) signs.add(Math.sign(omega)); }
        prevOmega = omega;
      }
      expect([...signs].sort()).toEqual(path === 'circle' ? [1] : [-1, 1]); // the figure-eight turns both ways
      for (const f of frames) {
        expect(f.x).toBeGreaterThanOrEqual(walk.bounds.x[0]! - 0.03);
        expect(f.x).toBeLessThanOrEqual(walk.bounds.x[1]! + 0.03);
        expect(Math.abs(f.z)).toBeLessThanOrEqual(0.25 + 0.03);
      }
      // It keeps to the path: a circle stays near radius 0.22 around its centre (one radius to the side of the anchor).
      if (path === 'circle') for (const f of frames.filter((x) => x.t > 15)) expect(Math.abs(Math.hypot(f.x - 0.22, f.z) - 0.22)).toBeLessThan(0.02);
    });
  }

  it('the caps bite: on a path tighter than allowed it never turns faster than the rate, never tighter than the radius, never on the spot; it widens the turn instead', () => {
    for (const steering of [{ ...TURNING.steering, turnDegPerSecond: 30 }, { ...TURNING.steering, minRadius: 0.4 }]) {
      const st = new PathSteer(demoPath({ path: 'figure8', radius: 0.05 }, 0), steering, V, 0.3, { x: 0, z: 0, heading: 0 });
      let h = 0, x = 0, z = 0, fastest = 0;
      for (let f = 0; f < 20 * FPS; f++) {
        st.step(1 / FPS);
        const omega = Math.abs(st.heading - h) * FPS, v = Math.hypot(st.x - x, st.z - z) * FPS;
        if (omega > 1e-9) { expect(v).toBeGreaterThan(0); expect(v / omega).toBeGreaterThanOrEqual(minTurnRadius(steering, v) - 2e-3); } // the minimum at this speed
        fastest = Math.max(fastest, omega);
        h = st.heading; x = st.x; z = st.z;
      }
      expect(fastest).toBeLessThanOrEqual(steering.turnDegPerSecond * DEG + 1e-9);
      expect(fastest).toBeGreaterThan(0.9 * Math.min(steering.turnDegPerSecond * DEG, V / steering.minRadius)); // it pushes against the cap
    }
  });

  it('the trace does not depend on the frame rate (30, 60 and 144 fps agree)', () => {
    const at = (fps: number) => { const { frames } = drive(machineFor({ path: 'figure8', radius: 0.22 }), 20, fps); return frames.at(-1)!; };
    const a = at(30), b = at(60), c = at(144);
    for (const o of [b, c]) { expect(o.x).toBeCloseTo(a.x, 6); expect(o.z).toBeCloseTo(a.z, 6); expect(o.heading).toBeCloseTo(a.heading, 6); }
  });

  it('refuses a demo that is tighter than the steering allows or leaves the bounds, and then the companion lives as before; interrupts are ignored during a demo', () => {
    expect(machineFor({ path: 'circle', radius: 0.1 }).demoUnavailable).toMatch(/tighter than the steering allows/);
    expect(machineFor({ path: 'figure8', radius: 0.3 }).demoUnavailable).toMatch(/leaves the walk bounds/);
    const life = drive(machineFor({ path: 'circle', radius: 0.1 }), 120).plays;
    expect(life.some((p) => p.reason === 'fidget')).toBe(true);
    const m = machineFor({ path: 'circle', radius: 0.22 });
    drive(m, 5);
    expect(m.interrupt('follow')).toMatchObject({ outcome: 'ignored', reason: expect.stringContaining('demo') });
  });

  it('the head leads: during a planned pivot the core reports the heading ahead before the body gets there', () => {
    // A life with a walk: the pivot before it is planned, so headingAhead(0.3) runs ahead of the heading.
    const d = card(undefined); d.behaviour.fidgets = [];
    const m = new CompanionMachine(readCompanion(d).data!, HELD, seededRandom(11));
    m.start();
    let led = 0;
    for (let f = 0; f < 20 * FPS; f++) {
      m.step(1 / FPS);
      if (m.state.turning) { const h = m.placement.heading, ahead = m.headingAhead(0.3); if (Math.abs(ahead - h) > 0.05) led++; }
    }
    expect(led).toBeGreaterThan(10);
  });
});
