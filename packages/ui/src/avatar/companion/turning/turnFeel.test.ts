// Round 6, ranks 1 and 3 (the review 2026-10-27): the chest announces steering in the air (a restrained bank into
// hover turns, eased out after the heading settles; forward pitch as translation builds, recovering while braking;
// tiny corrections upright), and the hips and tail finish after the chest, per energy, with the wing tips trailing,
// capped. The pure layer, plus the validator.
import { describe, it, expect } from 'vitest';
import { validateTurning, type TurningSpec } from '../behaviour.ts';
import { TurnLayer, type TurnPose, type TurnSample } from './turnLayer.ts';
import { airCaps, turningFor, validateTurnFeel, type TurnAirSpec } from './turnFeel.ts';

const FPS = 60, DT = 1 / FPS, DEG = Math.PI / 180;
const G = 9.81 / 0.7116931206594251;

it('Jet alone admits a 60 degree bank override; the base and public energies retain 30 degrees', () => {
  expect(validateTurnFeel({ energies: { jet: { air: { maxTurnBankDeg: 60 } } } })).toEqual([]);
  for (const energy of ['calm', 'lively', 'hyper']) expect(validateTurnFeel({ energies: { [energy]: { air: { maxTurnBankDeg: 60 } } } }).length).toBeGreaterThan(0);
  expect(validateTurnFeel({ energies: { jet: { air: { maxTurnBankDeg: 90 } } } }).length).toBeGreaterThan(0);
});
/** turning.test.ts's fixture (D3's base numbers), copied: importing a test file would run its suites here too. */
const TURNING: TurningSpec = {
  layer: true, easeSeconds: 0.25,
  lean: { gain: 8, groundFraction: 0.5, maxGroundDeg: 8, groundBones: { Spine1: 0.5, Spine2: 0.5 }, airBones: { Root: 1 } },
  pitch: { degPerUnitPerSecond: 50, maxDeg: 12, bones: { Root: 1 } },
  head: { leadSeconds: 0.3, maxDeg: 30, bones: { Neck1: 0.3, Neck2: 0.3, Head: 0.4 } },
  spine: { leadSeconds: 0.15, maxDeg: 12, bones: { Spine1: 0.4, Spine2: 0.6 } },
  tail: { trailSeconds: 0.25, frequencyHz: 1.2, dampingRatio: 0.35, maxDeg: 35, bones: { Tail1: 0.2, Tail2: 0.25, Tail3: 0.25, Tail4: 0.3 } },
  steering: { turnDegPerSecond: 90, turnAccelDegPerSecond2: 240, minRadius: 0.15 },
};
const AIR: TurnAirSpec = {
  turnBankDegPerDegPerSecond: 0.12, maxTurnBankDeg: 12, bankOutSeconds: 0.6, deadbandDegPerSecond: 8,
  forwardPitchDeg: 8, fullPitchUnitsPerSecond: 0.5, deadbandUnitsPerSecond: 0.04, brakePitchDeg: 3, brakeUnitsPerSecond2: 0.6,
};
const FEEL: TurningSpec = {
  ...TURNING, air: AIR,
  energies: {
    calm: { spine: { leadSeconds: 0.2, settleSeconds: 0.45 }, tail: { trailSeconds: 0.2, frequencyHz: 0.9, dampingRatio: 0.6, maxDeg: 22 } },
    hyper: { spine: { leadSeconds: 0.12, settleSeconds: 0.2 }, tail: { trailSeconds: 0.3, frequencyHz: 1.8, dampingRatio: 0.5, maxDeg: 35 } },
  },
  wingTips: { share: 0.25, maxDeg: 3, bones: { WingTip_L: 1, WingTip_R: 1 } },
};

/** A hover (airborne) that turns in place at `degPerS` for `turn` s after `still` s, then holds `after` s. */
function hoverTurn(degPerS: number, turn: number, still = 0.5, after = 3): TurnSample[] {
  const out: TurnSample[] = [];
  let h = 0;
  const n = Math.round((still + turn + after) * FPS);
  for (let i = 0; i <= n; i++) {
    const t = i * DT, w = t > still && t <= still + turn ? degPerS * DEG : 0;
    out.push({ dt: DT, x: 0, z: 0, y: 0, heading: h, headingAhead: h, airborne: true });
    h += w * DT;
  }
  return out;
}
/** A hover that translates straight along +z with speed profile v(t) (units/s). */
function drift(v: (t: number) => number, seconds: number, cruise = false): TurnSample[] {
  const out: TurnSample[] = [];
  let z = 0;
  for (let i = 0; i <= Math.round(seconds * FPS); i++) { out.push({ dt: DT, x: 0, z, y: 0, heading: 0, headingAhead: 0, airborne: true, cruise }); z += v(i * DT) * DT; }
  return out;
}
const play = (samples: TurnSample[], spec: TurningSpec = FEEL, energy: 'calm' | 'lively' | 'hyper' | null = null) => {
  const l = new TurnLayer(spec, G);
  l.setEnergy(energy);
  return samples.map((s) => ({ ...l.update(s) }));
};
const peak = (ps: TurnPose[], k: keyof TurnPose) => ps.reduce((m, p) => Math.max(m, Math.abs(p[k])), 0);

describe('rank 1: the chest announces steering in the air', () => {
  it('a hover turn in place banks into the turn (toward its centre), restrained under the cap; without `air` it stays upright as before', () => {
    const left = play(hoverTurn(90, 1)), right = play(hoverTurn(-90, 1));
    expect(peak(left, 'roll')).toBeGreaterThan(5 * DEG);
    expect(peak(left, 'roll')).toBeLessThanOrEqual(AIR.maxTurnBankDeg * DEG + 1e-9);
    expect(Math.max(...left.map((p) => p.roll))).toBeGreaterThan(0); // heading grows: toward the left, positive
    expect(Math.min(...right.map((p) => p.roll))).toBeLessThan(0);
    expect(peak(play(hoverTurn(90, 1), TURNING), 'roll')).toBe(0);
  });
  it('a tiny hover correction (under the deadband) stays exactly upright', () => {
    for (const p of play(hoverTurn(AIR.deadbandDegPerSecond * 0.9, 2))) expect(p.roll).toBe(0);
  });
  it('the bank eases out after the heading settles, slower than it came in, and lands on exactly level', () => {
    const ps = play(hoverTurn(90, 1.5, 0.5, 8));
    const top = peak(ps, 'roll'), half = top / 2;
    const start = Math.round(0.5 * FPS), stop = Math.round(2.0 * FPS);
    const riseHalf = ps.slice(start).findIndex((p) => p.roll >= half);
    const fallHalf = ps.slice(stop).findIndex((p) => p.roll <= half);
    expect(riseHalf).toBeGreaterThan(0);
    expect(fallHalf).toBeGreaterThan(riseHalf);
    expect(ps.at(-1)!.roll).toBe(0);
  });
  it('translation pitches the hover forward as it builds; the cruise clip carries its own (no bias); a slow drift stays upright', () => {
    const full = play(drift(() => AIR.fullPitchUnitsPerSecond, 3));
    expect(full.at(-1)!.pitch).toBeCloseTo(-AIR.forwardPitchDeg * DEG, 4);
    const half = play(drift(() => AIR.fullPitchUnitsPerSecond / 2, 3)).at(-1)!.pitch;
    expect(half).toBeLessThan(0);
    expect(half).toBeGreaterThan(-AIR.forwardPitchDeg * DEG);
    expect(play(drift(() => AIR.fullPitchUnitsPerSecond, 3, true)).at(-1)!.pitch).toBe(0);
    for (const p of play(drift(() => AIR.deadbandUnitsPerSecond * 0.8, 3))) expect(p.pitch).toBe(0);
    expect(play(drift(() => AIR.fullPitchUnitsPerSecond, 3), TURNING).at(-1)!.pitch).toBe(0); // without `air`: as before
  });
  it('braking recovers toward upright and past it, a touch nose up, then settles level', () => {
    // 1.5 s at full speed, a 0.6 s brake to a stop, then 3 s of hover.
    const v = (t: number) => (t < 1.5 ? AIR.fullPitchUnitsPerSecond : t < 2.1 ? AIR.fullPitchUnitsPerSecond * (1 - (t - 1.5) / 0.6) : 0);
    const ps = play(drift(v, 5.1));
    const braking = ps.slice(Math.round(1.6 * FPS), Math.round(2.3 * FPS));
    expect(Math.max(...braking.map((p) => p.pitch))).toBeGreaterThan(0.5 * DEG);
    expect(Math.max(...braking.map((p) => p.pitch))).toBeLessThanOrEqual(AIR.brakePitchDeg * DEG + 1e-9);
    expect(ps.at(-1)!.pitch).toBe(0);
  });
  it('the ground is untouched by `air`: a walk turn leans exactly as it did', () => {
    const ground = (spec: TurningSpec) => play(hoverTurn(90, 1).map((s) => ({ ...s, airborne: false })), spec).map((p) => [p.roll, p.pitch]);
    expect(ground(FEEL)).toEqual(ground(TURNING));
  });
});

describe('rank 3: the hips and the tail finish after the chest, per energy; the wing tips trail, capped', () => {
  it('turningFor merges an energy over the base and leaves the rest', () => {
    const calm = turningFor(FEEL, 'calm');
    expect(calm.tail.frequencyHz).toBe(0.9);
    expect(calm.tail.bones).toEqual(TURNING.tail.bones);
    expect(calm.head).toEqual(TURNING.head);
    expect(turningFor(FEEL, 'lively')).toBe(FEEL);
    expect(turningFor(FEEL, null)).toBe(FEEL);
  });
  it('the tail keeps trailing after the heading stops, and Calm\'s swing is smaller and slower than Hyper\'s', () => {
    const turn = hoverTurn(90, 1, 0.5, 4).map((s) => ({ ...s, airborne: false }));
    const calm = play(turn, FEEL, 'calm'), hyper = play(turn, FEEL, 'hyper');
    const stop = Math.round(1.5 * FPS);
    const peakAt = (ps: TurnPose[]) => ps.reduce((best, p, i) => (Math.abs(p.tailYaw) > Math.abs(ps[best]!.tailYaw) ? i : best), 0);
    expect(peak(calm, 'tailYaw')).toBeLessThan(peak(hyper, 'tailYaw'));
    expect(peakAt(calm)).toBeGreaterThan(peakAt(hyper));
    // Still countercurved (trailing, opposite the turn) a beat after the heading stopped.
    expect(hyper[stop + 6]!.tailYaw).toBeLessThan(0);
    expect(calm[stop + 6]!.tailYaw).toBeLessThan(0);
  });
  it('it settles once: after the first overshoot, no swing back reaches a fifth of it', () => {
    const ps = play(hoverTurn(90, 1, 0.5, 6).map((s) => ({ ...s, airborne: false })), FEEL, 'hyper').slice(Math.round(1.5 * FPS));
    const signs = ps.map((p) => Math.sign(p.tailYaw));
    const flip = signs.findIndex((s) => s > 0);
    expect(flip).toBeGreaterThan(0);
    const over = Math.max(...ps.slice(flip).map((p) => p.tailYaw));
    const back = ps.slice(flip).findIndex((p, i, a) => i > 0 && p.tailYaw < 0 && a[i - 1]!.tailYaw >= 0);
    if (back > 0) expect(Math.max(...ps.slice(flip + back).map((p) => -p.tailYaw))).toBeLessThan(over / 5);
  });
  it('the hips catch the chest later under Calm: the spine curve releases slower after the turn', () => {
    const turn = hoverTurn(90, 1, 0.5, 3).map((s) => ({ ...s, airborne: false }));
    const stop = Math.round(1.5 * FPS);
    const release = (ps: TurnPose[]) => { const top = Math.abs(ps[stop]!.spineYaw); return ps.slice(stop).findIndex((p) => Math.abs(p.spineYaw) < top / 2); };
    expect(release(play(turn, FEEL, 'calm'))).toBeGreaterThan(release(play(turn, FEEL, 'hyper')));
  });
  it('the wing tips trail the tail\'s way, never past their cap; without `wingTips` they stay at exactly 0', () => {
    const ps = play(hoverTurn(150, 1.5).map((s) => ({ ...s, airborne: false })), FEEL, 'hyper');
    expect(peak(ps, 'wingTipYaw')).toBeGreaterThan(0.5 * DEG);
    expect(peak(ps, 'wingTipYaw')).toBeLessThanOrEqual(3 * DEG + 1e-9);
    for (const p of ps) if (p.wingTipYaw !== 0) expect(Math.sign(p.wingTipYaw)).toBe(Math.sign(p.tailYaw));
    for (const p of play(hoverTurn(150, 1.5), TURNING)) expect(p.wingTipYaw).toBe(0);
  });
});

describe('the feel as data', () => {
  it('accepts the round 6 block and refuses bad numbers with their reasons', () => {
    expect(validateTurning(FEEL)).toEqual([]);
    const bad = validateTurning({ ...FEEL, air: { ...AIR, maxTurnBankDeg: 45 }, energies: { frantic: {}, calm: { tail: { frequencyHz: 0 } } }, wingTips: { share: 0.2, maxDeg: 8, bones: {} } });
    for (const word of ['air', 'energies keys', 'energies.calm.tail', 'wingTips']) expect(bad.some((e) => e.includes(`turning.${word}`)), word).toBe(true);
  });
});

describe('round 7, review item 2: the bank cue starts in the turn\'s lead-in and recovers after the heading settles (same caps)', () => {
  /** A hover turn on the machine's eased track (smoothstep over `seconds`), with the heading the core plans `lead` s ahead. */
  function easedTurn(degrees: number, seconds: number, still = 0.6, after = 3, lead = TURNING.head.leadSeconds): TurnSample[] {
    const h = (t: number) => { const u = Math.min(1, Math.max(0, (t - still) / seconds)); return degrees * DEG * u * u * (3 - 2 * u); };
    const out: TurnSample[] = [];
    for (let i = 0; i <= Math.round((still + seconds + after) * FPS); i++) {
      const t = i * DT;
      out.push({ dt: DT, x: 0, z: 0, y: 0, heading: h(t), headingAhead: h(t + lead), airborne: true });
    }
    return out;
  }
  it('the chest banks before the body has turned 2 degrees, and the hips (the heading) follow the chest, inside the 8 degree cap', () => {
    const turn = easedTurn(-165, 1.4), ps = play(turn, { ...FEEL, air: { ...AIR, maxTurnBankDeg: 8 } });
    const bankAt = ps.findIndex((p) => Math.abs(p.roll) >= 1 * DEG);
    const headAt = ps.findIndex((p) => Math.abs(p.headYaw) >= 1 * DEG);
    const hipsAt = turn.findIndex((s) => Math.abs(s.heading) >= 2 * DEG);
    expect(headAt).toBeGreaterThanOrEqual(0);
    expect(headAt).toBeLessThanOrEqual(bankAt); // the head chooses first
    expect(bankAt).toBeLessThan(hipsAt); // the chest commits before the hips have turned 2 degrees
    expect(peak(ps, 'roll')).toBeLessThanOrEqual(8 * DEG + 1e-9);
    expect(Math.sign(ps[bankAt]!.roll)).toBe(-1); // into the turn (a decreasing heading banks negative)
  });
  it('the bank recovers after the heading settles: still over half its peak when the turn ends, level later', () => {
    const turn = easedTurn(-165, 1.4, 0.6, 8), ps = play(turn, { ...FEEL, air: { ...AIR, maxTurnBankDeg: 8 } });
    const settled = Math.round((0.6 + 1.4) * FPS);
    expect(Math.abs(ps[settled]!.roll)).toBeGreaterThan(peak(ps, 'roll') / 2);
    expect(ps.at(-1)!.roll).toBe(0);
  });
  it('the chest (spine) leads in the air too, before the hips have turned 2 degrees', () => {
    const turn = easedTurn(-165, 1.4), ps = play(turn);
    const chestAt = ps.findIndex((p) => Math.abs(p.spineYaw) >= 0.5 * DEG);
    expect(chestAt).toBeLessThan(turn.findIndex((s) => Math.abs(s.heading) >= 2 * DEG));
  });
});

// Round 9 (the banked curve, and the jet-ready steer): a hover that travels while it turns now has a coordinated bank
// (v x omega), which no air turn had before. The roll is an axis held to the air feel's own bank cap (the air body is
// measured leaned to it, so the banked wings stay inside it), never the ground's 35 deg lean cap; and the roll and the
// pitch axes take their rate and cap per energy as data (turning.energies.<e>.air), the clearance measured at the widest.
describe('round 9: the air axes, a rate and a cap each, per energy', () => {
  /** A hover travelling at v u/s along its heading while it turns at degPerS (a banked curve). */
  const curve = (v: number, degPerS: number, seconds = 1.5): TurnSample[] => {
    const out: TurnSample[] = [];
    let h = 0, x = 0, z = 0;
    for (let i = 0; i <= Math.round(seconds * FPS); i++) {
      out.push({ dt: DT, x, z, y: 0, heading: h, headingAhead: h + degPerS * DEG * 0.3, airborne: true });
      h += degPerS * DEG * DT; x += Math.sin(h) * v * DT; z += Math.cos(h) * v * DT;
    }
    return out;
  };
  it('a banked curve rolls into the turn up to the air bank cap, never past it (not the ground lean cap); with no air feel it does not roll', () => {
    expect(Math.max(...play(curve(0.6, 180), TURNING).map((p) => Math.abs(p.roll)))).toBe(0); // B1b: no air feel, no air roll
    const ps = play(curve(0.6, 180));
    expect(peak(ps, 'roll')).toBeGreaterThan(AIR.maxTurnBankDeg * DEG * 0.95); // it banks to the cap at speed
    expect(peak(ps, 'roll')).toBeLessThanOrEqual(AIR.maxTurnBankDeg * DEG + 1e-9);
  });
  it('an energy sets its own bank cap and rates; absent, the base; the merge keeps every other air number', () => {
    const spec: TurningSpec = { ...FEEL, energies: { ...FEEL.energies, hyper: { ...FEEL.energies!.hyper, air: { maxTurnBankDeg: 6, bankInSeconds: 0.5, pitchSeconds: 0.4 } } } };
    const hyper = turningFor(spec, 'hyper').air!, calm = turningFor(spec, 'calm').air!;
    expect(hyper).toMatchObject({ maxTurnBankDeg: 6, bankInSeconds: 0.5, pitchSeconds: 0.4, bankOutSeconds: AIR.bankOutSeconds, forwardPitchDeg: AIR.forwardPitchDeg });
    expect(calm).toEqual(AIR);
    expect(peak(play(curve(0.6, 180), spec, 'hyper'), 'roll')).toBeLessThanOrEqual(6 * DEG + 1e-9);
    // A slower bank in (0.5 s against 0.25 s) has banked less a tenth of a second in.
    const at = Math.round(0.1 * FPS) + 18; // past the headingAhead lead
    expect(Math.abs(play(curve(0.6, 180), spec, 'hyper')[at]!.roll)).toBeLessThan(Math.abs(play(curve(0.6, 180), spec, 'calm')[at]!.roll));
  });
  it('the air body is measured at the widest caps any energy declares (airCaps)', () => {
    const spec: TurningSpec = { ...FEEL, energies: { hyper: { air: { maxTurnBankDeg: 20, forwardPitchDeg: 10 } }, calm: { air: { brakePitchDeg: 5 } } } };
    expect(airCaps(spec)).toMatchObject({ maxTurnBankDeg: 20, forwardPitchDeg: 10, brakePitchDeg: 5, bankOutSeconds: AIR.bankOutSeconds });
    expect(airCaps(FEEL)).toEqual(AIR);
  });
  it('the axes as data: known axes in range accepted, the rest refused with the reason', () => {
    expect(validateTurnFeel({ air: { ...AIR, bankInSeconds: 0.3, pitchSeconds: 0.3 }, energies: { hyper: { air: { maxTurnBankDeg: 10, bankOutSeconds: 0.8 } } } })).toEqual([]);
    expect(validateTurnFeel({ energies: { hyper: { air: { maxTurnBankDeg: 45 } } } }).join()).toMatch(/energies\.hyper\.air takes/);
    expect(validateTurnFeel({ energies: { hyper: { air: { rollDeg: 360 } } } }).join()).toMatch(/energies\.hyper\.air takes/);
    expect(validateTurnFeel({ air: { ...AIR, bankInSeconds: 0 } }).join()).toMatch(/bankInSeconds and pitchSeconds/);
  });
});

// Rule R-A: during an authored maneuver the clip owns the body attitude. The maneuver holds
// the layer's attitude (its roll and pitch) at zero: they ease out, never snap, and come back once released.
it('holdAttitude eases the roll and the pitch to exactly 0 under a banked climbing hover turn, and they return on release', () => {
  const layer = new TurnLayer({ ...TURNING, air: AIR }, G);
  let h = 0, y = 0;
  const step = () => { h += 60 * DEG * DT; y += 0.1 * DT; return layer.update({ dt: DT, x: 0, z: 0, y, heading: h, headingAhead: h + 60 * DEG * 0.3, airborne: true }); };
  for (let i = 0; i < 2 * FPS; i++) step();
  const turning = step();
  expect(Math.abs(turning.roll)).toBeGreaterThan(3 * DEG);
  expect(Math.abs(turning.pitch)).toBeGreaterThan(3 * DEG);
  layer.holdAttitude(true);
  const first = step();
  expect(Math.abs(first.roll)).toBeGreaterThan(Math.abs(turning.roll) * 0.8); // an ease, not a cut
  let held = first;
  for (let i = 0; i < 6 * FPS; i++) held = step(); // the bank eases out over bankOutSeconds (a critically damped follow)
  expect(held.roll).toBe(0);
  expect(held.pitch).toBe(0);
  expect(held.headYaw).not.toBe(0); // the head still leads the turn: only the attitude is held
  layer.holdAttitude(false);
  let back = held;
  for (let i = 0; i < 2 * FPS; i++) back = step();
  expect(back.roll).toBeCloseTo(turning.roll, 3);
});

it('skipped says the last sample was a skip (a turn clip handing its yaw to the heading): no motion measured', () => {
  const layer = new TurnLayer(TURNING, G);
  layer.update({ dt: DT, x: 0, z: 0, y: 0, heading: 0, headingAhead: 0, airborne: false });
  layer.skip();
  layer.update({ dt: DT, x: 0, z: 0, y: 0, heading: 1, headingAhead: 1, airborne: false });
  expect(layer.skipped).toBe(true);
  layer.update({ dt: DT, x: 0, z: 0, y: 0, heading: 1, headingAhead: 1, airborne: false });
  expect(layer.skipped).toBe(false);
});
