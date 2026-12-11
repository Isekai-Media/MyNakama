// The walk seams (phase C part 2, E1; round 1 findings H-F1, H-F2, L-F1, C-F7, C-F2):
// - a pivot is a behaviour of its own (mode 'turn'), so the governor draws it at full rate, never the resting ceiling
//   (round 1 drew a 90° pivot in 15° steps at 12 fps);
// - the turn back to the facing starts AT the stop, inside the last stride, not a fade later (no stop-then-pivot);
// - the pivot's rate is the energy's (LifeTempo.turnDegPerSecond), the walk's own without one;
// - `turnTo` is an eased, head-led pivot for a caller that wants a facing (an arrival), where `face` places at once;
// - every pivot of 30° or more is announced once, for the film's timeline.
import { describe, it, expect } from 'vitest';
import { readCompanion, type CompanionData } from './behaviour.ts';
import { CompanionMachine, seededRandom, TURN_TELEMETRY_DEG, type Play } from './machine.ts';

const FPS = 60;
const CYCLE = 20 / 30;
const SPEED = 0.24;
const BOUNDS = { x: [-0.8, 0.8] as [number, number], z: [-0.25, 0.25] as [number, number] };
const walk = { clip: 'walk_forward', weight: 2, distance: [0.3, 0.8] as [number, number], bounds: BOUNDS, forward: '+z' as const, turnDegPerSecond: 90, settleFacing: true, fades: { start: 0.3, stop: 0.3 } };
const card = {
  id: 'fixture', baseLoop: 'stand_idle', clips: [],
  speeds: { walk_forward: { groundSpeedUnitsPerSecond: SPEED, strideUnits: 0.16 } },
  behaviour: {
    version: 1, gapSeconds: [8, 20], interruptQueue: 1,
    fidgets: [{ clip: 'curious_tilt', weight: 2 }],
    fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
    interrupts: { follow: 'curious_tilt' },
    walk,
  },
};
const HELD = new Map([['stand_idle', 4], ['curious_tilt', 4], ['walk_forward', CYCLE]]);
const data = (): CompanionData => readCompanion(structuredClone(card)).data!;

function run(machine: CompanionMachine, seconds: number) {
  const plays: Play[] = [machine.start()];
  const frames: Array<{ t: number; heading: number; mode: string; turning: boolean; x: number; z: number }> = [];
  for (let f = 0; f < seconds * FPS; f++) {
    plays.push(...machine.step(1 / FPS));
    const p = machine.placement;
    frames.push({ t: (f + 1) / FPS, heading: p.heading, mode: machine.state.mode, turning: machine.state.turning, x: p.x, z: p.z });
  }
  return { plays, frames };
}

describe('the pivot is its own behaviour', () => {
  it('while it pivots on the base loop its mode is turn (full cost to the governor); standing still it is base', () => {
    const { plays, frames } = run(new CompanionMachine(data(), HELD, seededRandom(1)), 60);
    const start = plays.find((p) => p.reason === 'walk')!;
    const before = frames.filter((f) => f.t < start.at);
    const pivoting = before.filter((f) => f.turning);
    expect(pivoting.length).toBeGreaterThan(0);
    expect(pivoting.every((f) => f.mode === 'turn')).toBe(true);
    expect(before.filter((f) => !f.turning).every((f) => f.mode !== 'turn')).toBe(true);
    expect(before.some((f) => !f.turning && f.mode === 'base')).toBe(true);
  });
});

describe('the turn back to the facing', () => {
  it('starts at the stop (inside the last stride), never a fade later', () => {
    const { plays, frames } = run(new CompanionMachine(data(), HELD, seededRandom(1)), 60);
    const start = plays.find((p) => p.reason === 'walk')!;
    const back = plays[plays.indexOf(start) + 1]!;
    expect(back.reason).toBe('return');
    const at = (t: number) => frames.find((f) => f.t >= t - 1e-9)!.heading;
    // The heading is already moving 3 frames after the return (it used to hold still for the stop's whole fade).
    expect(Math.abs(at(back.at + 3 / FPS) - at(back.at))).toBeGreaterThan(1e-4);
    expect(frames.at(-1)!.heading).toBeCloseTo(0, 9);
  });
});

describe('the pivot rate is the energy\'s', () => {
  /** The first pivot toward a walk, as announced. */
  const pivotSeconds = (m: CompanionMachine) => {
    m.start();
    for (let f = 0; f < 60 * FPS; f++) {
      m.step(1 / FPS);
      const t = m.takeTurns().find((x) => x.why === 'walk');
      if (t) return { seconds: t.seconds, degrees: Math.abs(t.degrees) };
    }
    throw new Error('no pivot toward a walk in 60 s');
  };

  it('the walk\'s rate without a tempo; a calm tempo slows it, a hyper one quickens it', () => {
    const plain = pivotSeconds(new CompanionMachine(data(), HELD, seededRandom(1)));
    expect(plain.seconds).toBeCloseTo(plain.degrees / walk.turnDegPerSecond, 1);
    const calm = new CompanionMachine(data(), HELD, seededRandom(1));
    calm.setTempo({ turnDegPerSecond: 70 });
    const slow = pivotSeconds(calm);
    expect(slow.seconds).toBeCloseTo(slow.degrees / 70, 1);
    const hyper = new CompanionMachine(data(), HELD, seededRandom(1));
    hyper.setTempo({ turnDegPerSecond: 150 });
    const quick = pivotSeconds(hyper);
    expect(quick.seconds).toBeCloseTo(quick.degrees / 150, 1);
  });
});

describe('turnTo: a facing reached by an eased pivot', () => {
  it('turns at the pivot rate to the heading, head-led (headingAhead runs ahead of the body), and announces it', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    m.start();
    m.step(0.1);
    expect(m.turnTo(Math.PI / 2)).toBe(true);
    expect(m.state.mode).toBe('turn');
    expect(m.headingAhead(0.3)).toBeGreaterThan(m.placement.heading);
    const announced = m.takeTurns();
    expect(announced).toEqual([{ degrees: 90, seconds: 1, why: 'facing' }]);
    for (let i = 0; i < 70; i++) m.step(1 / FPS);
    expect(m.placement.heading).toBeCloseTo(Math.PI / 2, 9);
    expect(m.state.mode).toBe('base');
    expect(m.turnTo(Math.PI / 2)).toBe(false); // already facing it
  });

  it('never while it walks or flies (a facing then waits for the ground, as face does)', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    const { plays } = run(m, 0);
    void plays;
    // Drive to the walk.
    let walking = false;
    for (let i = 0; i < 60 * FPS && !walking; i++) { m.step(1 / FPS); walking = m.state.walking; }
    expect(walking).toBe(true);
    expect(m.turnTo(Math.PI)).toBe(false);
  });
});

describe('turn telemetry', () => {
  it('every pivot of the threshold or more is announced once, with its degrees, seconds and why; smaller ones are not', () => {
    expect(TURN_TELEMETRY_DEG).toBe(30);
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    const plays: Play[] = [m.start()];
    const turns: Array<{ degrees: number; seconds: number; why: string }> = [];
    for (let f = 0; f < 60 * FPS; f++) { plays.push(...m.step(1 / FPS)); turns.push(...m.takeTurns()); }
    const walks = plays.filter((p) => p.reason === 'walk').length;
    expect(walks).toBeGreaterThan(0);
    expect(turns.filter((t) => t.why === 'walk').length).toBeGreaterThan(0);
    expect(turns.filter((t) => t.why === 'facing').length).toBeGreaterThan(0);
    for (const t of turns) {
      expect(Math.abs(t.degrees)).toBeGreaterThanOrEqual(TURN_TELEMETRY_DEG);
      expect(t.seconds).toBeGreaterThan(0);
    }
    expect(m.takeTurns()).toEqual([]); // taken once
  });
});
