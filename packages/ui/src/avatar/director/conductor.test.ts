// The conductor (phase D, slice D-B), pure:
// - item 7: a spot visit's arrival turns to the spot's heading with an eased, head-led pivot (`turnTo`), never an instant
//   snap; a pivot it cannot start yet (the walk's stop still fading) waits for the base loop, and gives up after a while
//   rather than snapping;
// - item 11: contract C4 counts to the base loop's seam while a directive waits for it (the moment it visibly moves), not
//   to the director's tick that posted it.
import { describe, it, expect } from 'vitest';
import { Director } from './director.ts';
import { Conductor, ARRIVAL_TURN_WAIT_S, type DirectorTarget } from './conductor.ts';
import { resolveDirector, type DirectorSpec } from './directorSpec.ts';
import { seededRandom } from '../companion/machine.ts';

const SPEC: DirectorSpec = resolveDirector({
  intents: {
    idle: { life: true }, look_around: { clip: 'look_around' }, stretch: { clip: 'stretch_yawn' }, settle: { posture: 'lie' },
    play: { walk: true }, sit: { posture: 'sit' }, lie: { posture: 'lie' }, sleep: { posture: 'sleep' }, wake: { posture: 'stand' },
  },
});

/** A stand-in companion: it navigates when sent to a spot, and pivots only when `canPivot`. */
function fake(spotFacing = 1.2) {
  const calls: string[] = [];
  const t = {
    idle: true, navigating: false, posture: 'stand', spots: ['play'] as DirectorTarget['spots'], ledges: [] as string[],
    canPivot: true, secondsToSeam: null as number | null,
    setLife: () => {}, direct: (d: unknown) => calls.push(`direct ${JSON.stringify(d)}`), place: () => false, avoid: () => {},
    // One visit: the world then offers no spot, so no second visit starts while the first one's arrival is checked.
    goToSpot: () => { t.navigating = true; t.spots = []; calls.push('goToSpot'); return { facing: spotFacing }; },
    turnTo: (h: number) => { if (!t.canPivot) return false; calls.push(`turnTo ${h}`); return true; },
    face: (h: number) => calls.push(`face ${h}`),
  };
  return { t, calls };
}

function visiting(target: DirectorTarget) {
  const d = new Director(SPEC, seededRandom(1));
  d.setVisitEvery([1, 1]);
  d.input(0);
  const c = new Conductor(d, target, SPEC.tickSeconds);
  let now = 0;
  const run = (s: number) => { for (let i = 0; i < Math.round(s / 0.05); i++) { now += 50; d.input(now); c.update(0.05, now, 15); } };
  return { c, run };
}

describe('item 7: an arrival turns, eased', () => {
  it('arrived at a spot: it pivots to the spot\'s heading (turnTo), never an instant face', () => {
    const { t, calls } = fake(1.2);
    const { run } = visiting(t);
    run(6);
    expect(calls).toContain('goToSpot');
    t.navigating = false;
    run(0.1);
    expect(calls.filter((c) => c.startsWith('turnTo') || c.startsWith('face'))).toEqual(['turnTo 1.2']);
  });

  it('a pivot it cannot start yet waits for the base loop, then turns once', () => {
    const { t, calls } = fake(-0.7);
    const { run } = visiting(t);
    run(6);
    t.canPivot = false;
    t.navigating = false;
    run(1);
    expect(calls.filter((c) => c.startsWith('turnTo'))).toEqual([]);
    t.canPivot = true;
    run(1);
    expect(calls.filter((c) => c.startsWith('turnTo') || c.startsWith('face'))).toEqual(['turnTo -0.7']);
  });

  it('gives up after ARRIVAL_TURN_WAIT_S rather than snapping', () => {
    const { t, calls } = fake(0.4);
    const { run } = visiting(t);
    run(6);
    t.canPivot = false;
    t.navigating = false;
    run(ARRIVAL_TURN_WAIT_S + 0.5);
    t.canPivot = true;
    run(1);
    expect(calls.filter((c) => c.startsWith('turnTo') || c.startsWith('face'))).toEqual([]);
  });
});

describe('item 11: C4 counts to the seam while a directive waits for it', () => {
  it('a directive waiting for the base loop\'s seam: the time to that seam', () => {
    const { t } = fake();
    const d = new Director(SPEC, seededRandom(1));
    d.setVisitEvery([600, 600]);
    d.input(0);
    const c = new Conductor(d, t, SPEC.tickSeconds);
    c.update(2.01, 2010, 15);
    const scheduled = c.msUntilNextBehaviour()!;
    expect(scheduled).toBeGreaterThan(100_000); // the next visit, minutes away
    t.secondsToSeam = 5.5;
    expect(c.msUntilNextBehaviour()).toBe(5500);
    t.secondsToSeam = 0;
    expect(c.msUntilNextBehaviour()).toBe(0);
    t.secondsToSeam = null; // taken: the director's own schedule again
    expect(c.msUntilNextBehaviour()).toBe(scheduled);
  });

  it('nothing scheduled (asleep) but a directive waiting: still the seam', () => {
    const { t } = fake();
    const d = new Director(SPEC, seededRandom(1));
    const c = new Conductor(d, t, SPEC.tickSeconds);
    expect(c.msUntilNextBehaviour()).toBeNull(); // never updated, nothing waits
    t.secondsToSeam = 3;
    c.update(0.05, 50, 15);
    expect(c.msUntilNextBehaviour()).toBe(3000);
  });
});
