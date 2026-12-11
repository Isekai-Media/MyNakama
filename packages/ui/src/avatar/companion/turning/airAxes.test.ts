import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { AirAxis, RollPhase, airFor, validateAir, type AirSpec } from './airAxes.ts';
import { TurnLayer, type TurnSample } from './turnLayer.ts';
import { turningFor, airCaps, airPitchReach } from './turnFeel.ts';
import type { TurningSpec } from '../behaviour.ts';

const DEG = Math.PI / 180;
const AIR: AirSpec = {
  version: 1, enabled: false, rollCommand: { enabled: false, maxTurns: 1 },
  energies: { jet: {
    enabled: true,
    yaw: { maxRateDegPerSecond: 240, maxAccelDegPerSecond2: 720 },
    pitch: { maxRateDegPerSecond: 120, maxAccelDegPerSecond2: 360, maxClimbDeg: 60, maxDiveDeg: 60 },
    roll: { maxRateDegPerSecond: 360, maxAccelDegPerSecond2: 720 },
    rollCommand: { enabled: true, maxTurns: 1 },
  } },
};
const card = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const base: TurningSpec = card.behaviour.turning;
const turning: TurningSpec = { ...base, energies: { ...base.energies, jet: { air: { maxTurnBankDeg: 60 } } } };
const sample = (time: number, dt = 1 / 60, climb = 0): TurnSample => ({ dt, x: 0, z: time * 0.6, y: time * climb, heading: 0, headingAhead: 0, airborne: true, cruise: true });

describe('air data and explicit test capability', () => {
  it('declares Jet without enabling it or changing ordinary clearance and feel', () => {
    expect(validateAir(AIR)).toEqual([]);
    expect(airFor(AIR, 'jet')).toBeNull();
    expect(airFor(AIR, 'hyper', true)).toBeNull();
    expect(airFor(AIR, 'jet', true)?.pitch.maxClimbDeg).toBe(60);
    expect(turningFor(turning, 'jet')).toBe(turning);
    expect(turningFor(turning, 'jet', true).air?.maxTurnBankDeg).toBe(60);
    expect(turningFor(turning, 'jet', true).tail).toEqual(turningFor(base, 'hyper').tail);
    expect(airCaps(turning)).toEqual(airCaps(base));
    expect(airPitchReach(turning)).toBe(base.pitch.maxDeg);
    expect(airPitchReach(turning, airFor(AIR, 'jet', true)!)).toBe(60);
  });
  it('merges complete axis defaults with per-energy overrides', () => {
    const defaults = AIR.energies!.jet!;
    const data: AirSpec = { version: 1, ...defaults, enabled: true, energies: { lively: { pitch: { maxClimbDeg: 30 } } } };
    expect(validateAir(data)).toEqual([]);
    expect(airFor(data, 'lively')?.pitch).toMatchObject({ maxClimbDeg: 30, maxDiveDeg: 60, maxRateDegPerSecond: 120 });
  });
  it.each([
    { version: 2 }, { energies: { unknown: {} } },
    { energies: { jet: { enabled: true } } },
    { yaw: { maxRateDegPerSecond: 0 } }, { roll: { maxAccelDegPerSecond2: Infinity } },
    { pitch: { maxClimbDeg: 90 } }, { pitch: { maxDiveDeg: -1 } },
    { rollCommand: { enabled: true, maxTurns: 2 } }, { enabled: 'yes' },
  ])('refuses invalid or incomplete air data: %j', (patch) => {
    const bad = { ...AIR, ...patch };
    expect(validateAir(bad).length).toBeGreaterThan(0);
    expect(airFor(bad as AirSpec, 'jet', true)).toBeNull();
  });
});

describe('bounded air axis, radians after the measured ease', () => {
  it.each([30, 60, 120])('limits rate and acceleration, stops at the cap at %i Hz', (fps) => {
    const axis = new AirAxis({ maxRateDegPerSecond: 90, maxAccelDegPerSecond2: 180 }, [-30 * DEG, 60 * DEG]);
    let velocity = 0;
    for (let i = 0; i < fps * 4; i++) {
      axis.step(10, 1 / fps);
      expect(axis.angle).toBeGreaterThanOrEqual(-30 * DEG - 1e-10);
      expect(axis.angle).toBeLessThanOrEqual(60 * DEG + 1e-10);
      expect(Math.abs(axis.velocity)).toBeLessThanOrEqual(90 * DEG + 1e-10);
      expect(Math.abs(axis.velocity - velocity)).toBeLessThanOrEqual(180 * DEG / fps + 1e-9);
      velocity = axis.velocity;
    }
    expect(axis.angle).toBeCloseTo(60 * DEG, 10);
    expect(axis.velocity).toBe(0);
    expect(axis.target).toBe(60 * DEG);
  });
  it('retargets continuously, braking before reversing, and never escapes its bounds', () => {
    const axis = new AirAxis({ maxRateDegPerSecond: 90, maxAccelDegPerSecond2: 180 }, [-1, 1]);
    axis.step(1, 0.25);
    const before = axis.velocity;
    axis.step(-1, 1 / 120);
    expect(axis.velocity).toBeGreaterThan(0);
    expect(Math.abs(axis.velocity - before)).toBeLessThanOrEqual(Math.PI / 120 + 1e-10);
    for (let i = 0; i < 480; i++) { axis.step(-1, 1 / 120); expect(Math.abs(axis.angle)).toBeLessThanOrEqual(1 + 1e-9); }
    expect(axis.angle).toBe(-1);
    expect(axis.velocity).toBe(0);
  });
  it('unwraps yaw at +/-pi, and a stalled frame consumes at most 0.25 seconds', () => {
    const limits = { maxRateDegPerSecond: 90, maxAccelDegPerSecond2: 180 };
    const yaw = new AirAxis(limits, undefined, 179 * DEG);
    for (let i = 0; i < 120; i++) yaw.stepHeading(-179 * DEG, 1 / 60);
    expect(yaw.angle).toBeCloseTo(181 * DEG, 10);
    const a = new AirAxis(limits), b = new AirAxis(limits);
    a.step(1, 10); b.step(1, 0.25);
    expect(a.angle).toBe(b.angle);
    expect(a.velocity).toBe(b.velocity);
    a.step(1, 0); a.step(NaN, 1); a.step(1, Infinity);
    expect(a.angle).toBe(b.angle);
  });
  it('agrees at shared instants at 30/60/120 Hz, including retargeting with nonzero velocity', () => {
    const traces = [30, 60, 120].map((fps) => {
      const axis = new AirAxis({ maxRateDegPerSecond: 90, maxAccelDegPerSecond2: 180 }, [-1, 1]);
      const trace: number[][] = [];
      for (let i = 0; i < fps * 4; i++) {
        axis.step(i < fps / 2 ? 1 : -1, 1 / fps);
        if ((i + 1) % (fps / 30) === 0) trace.push([axis.angle, axis.velocity]);
      }
      return trace;
    });
    for (const trace of traces.slice(1)) trace.forEach((state, i) => state.forEach((n, j) => expect(n).toBeCloseTo(traces[0]![i]![j]!, 9)));
  });
});

describe('one full unwrapped roll', () => {
  it.each([1, -1] as const)('passes every quarter, stops at one revolution, and completes once (%i)', (direction) => {
    const roll = new RollPhase(direction, AIR.energies!.jet!.roll! as Required<NonNullable<AirSpec['roll']>>);
    const seen = new Set<number>();
    let completions = 0, previous = 0, velocity = 0;
    for (let i = 0; i < 360; i++) {
      if (roll.step(1 / 120)) completions++;
      expect(direction * roll.angle).toBeGreaterThanOrEqual(direction * previous - 1e-10);
      expect(Math.abs(roll.velocity)).toBeLessThanOrEqual(2 * Math.PI + 1e-10);
      expect(Math.abs(roll.velocity - velocity)).toBeLessThanOrEqual(4 * Math.PI / 120 + 1e-9);
      for (const quarter of [1, 2, 3, 4]) if (direction * roll.angle >= quarter * Math.PI / 2 - 1e-9) seen.add(quarter);
      previous = roll.angle; velocity = roll.velocity;
    }
    expect([...seen]).toEqual([1, 2, 3, 4]);
    expect(roll.angle).toBe(direction * 2 * Math.PI);
    expect(roll.velocity).toBe(0);
    expect(completions).toBe(1);
  });
});

describe('TurnLayer keeps measurement and adds the enabled axis limits after its ease', () => {
  it.each(['calm', 'lively', 'hyper'] as const)('%s is exactly unchanged with disabled Jet declared', (energy) => {
    const a = new TurnLayer(base, 9.81), b = new TurnLayer(turning, 9.81, AIR);
    a.setEnergy(energy); b.setEnergy(energy);
    for (let i = 0; i < 240; i++) {
      const s = { ...sample(i / 60, 1 / 60, 0.1), heading: i / 100, headingAhead: i / 100 + 0.3 };
      expect(b.update(s)).toEqual(a.update(s));
    }
  });
  it('Jet is measured too: straight level is zero, climb pitches up, and a travelling turn banks', () => {
    const layer = new TurnLayer(turning, 9.81, AIR); layer.setEnergy('jet', true);
    for (let i = 0; i < 60; i++) expect(layer.update(sample(i / 60))).toMatchObject({ roll: 0, pitch: 0 });
    let p = layer.update(sample(1));
    for (let i = 61; i <= 300; i++) p = layer.update({ ...sample(i / 60, 1 / 60, 1), heading: (i - 60) / 60, headingAhead: (i - 60) / 60 });
    expect(layer.measured.vy).toBeCloseTo(1, 8);
    expect(layer.measured.omega).toBeCloseTo(1, 8);
    expect(p.pitch).toBeGreaterThan(base.pitch.maxDeg * DEG);
    expect(p.pitch).toBeLessThanOrEqual(60 * DEG);
    expect(p.roll).toBeGreaterThan(0);
    expect(p.roll).toBeLessThanOrEqual(60 * DEG);
  });
  it('mechanical limits act after the existing ease; a repeated energy selection never resets velocity', () => {
    const slow = structuredClone(AIR);
    slow.energies!.jet!.roll = { maxRateDegPerSecond: 4, maxAccelDegPerSecond2: 8 };
    slow.energies!.jet!.pitch = { ...slow.energies!.jet!.pitch, maxRateDegPerSecond: 4, maxAccelDegPerSecond2: 8 };
    const limited = new TurnLayer(turning, 9.81, slow), repeated = new TurnLayer(turning, 9.81, slow);
    limited.setEnergy('jet', true); repeated.setEnergy('jet', true);
    let previous = { roll: 0, pitch: 0 };
    for (let i = 0; i < 60; i++) {
      const s = { ...sample(i / 60, 1 / 60, 1), heading: i / 60, headingAhead: i / 60 };
      const p = limited.update(s); repeated.setEnergy('jet', true);
      expect(repeated.update(s)).toEqual(p);
      for (const axis of ['roll', 'pitch'] as const) expect(Math.abs(p[axis] - previous[axis])).toBeLessThanOrEqual(4 * DEG / 60 + 1e-10);
      previous = p;
    }
    expect(previous.pitch).toBeGreaterThan(DEG);
    expect(previous.pitch).toBeLessThan(4 * DEG);
  });
  it('refuses a mid-roll energy switch, holds phase across skip, and keeps steady measured pitch', () => {
    const layer = new TurnLayer(turning, 9.81, AIR); layer.setEnergy('jet', true);
    for (let i = 0; i <= 600; i++) layer.update(sample(i / 60, 1 / 60, 0.2));
    expect(layer.beginRoll(-1).ok).toBe(true);
    const first = layer.update(sample(601 / 60, 1 / 60, 0.2));
    expect(layer.setEnergy('calm')).toBe(false);
    layer.skip(); expect(layer.update(sample(602 / 60, 1 / 60, 0.2))).toEqual(first);
    let pose = first;
    for (let i = 603; i <= 780; i++) {
      pose = layer.update(sample(i / 60, 1 / 60, 0.2));
      expect(pose.pitch).toBeCloseTo(base.pitch.degPerUnitPerSecond * 0.2 * DEG, 8);
    }
    expect(layer.rolling).toBe(false);
    expect(pose.roll).toBe(0);
    expect(layer.setEnergy('calm')).toBe(true);
  });
  it('a reserved roll overrides bank only, keeps measured pitch, refuses busy/ground/disabled/no-feel', () => {
    const layer = new TurnLayer(turning, 9.81, AIR); layer.setEnergy('jet', true);
    expect(layer.beginRoll(1).ok).toBe(false);
    for (let i = 0; i <= 120; i++) layer.update(sample(i / 60));
    expect(layer.beginRoll(1)).toEqual({ ok: true });
    expect(layer.beginRoll(-1)).toMatchObject({ ok: false, reason: 'busy' });
    let peak = 0, pitch = 0, completions = 0;
    for (let i = 1; i <= 240; i++) {
      const pose = layer.update({ ...sample(2 + i / 60), y: i / 60 * 0.3 });
      peak = Math.max(peak, pose.roll); pitch = Math.max(pitch, pose.pitch);
      if (layer.takeRollCompletion()) completions++;
    }
    expect(peak).toBeGreaterThan(1.9 * Math.PI);
    expect(pitch).toBeGreaterThan(5 * DEG);
    expect(layer.update(sample(6 + 1 / 60)).roll).toBeCloseTo(0, 10);
    expect(completions).toBe(1);
    expect(layer.takeRollCompletion()).toBe(false);
    const disabled = new TurnLayer(turning, 9.81, AIR); disabled.update(sample(0));
    expect(disabled.beginRoll(1).ok).toBe(false);
    const noFeel = new TurnLayer({ ...turning, air: undefined }, 9.81, AIR); noFeel.setEnergy('jet', true); noFeel.update(sample(0));
    expect(noFeel.beginRoll(1).ok).toBe(false);
  });
});
