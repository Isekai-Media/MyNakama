// C4 counts to the seam: `secondsToSeam` on the machine and the actor,
// the wall seconds until a waiting directive is taken at the base loop's seam (after any pivot it waits for); null when
// none waits. The director's C4 reads it, so the governor holds full rate only for the wait that is really left.
import { describe, it, expect } from 'vitest';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { FLYER_HELD, flyerData } from './testkit/flyer.ts';

const FPS = 30;
const still = () => {
  const m = new CompanionMachine(flyerData((c) => { delete (c.behaviour as { flight?: unknown }).flight; }), FLYER_HELD, seededRandom(1), { lift: null });
  m.setLife(false);
  m.start();
  return m;
};
/** Step until the directive's clip starts; its start time. */
const until = (m: CompanionMachine, clip: string): number => {
  for (let i = 0; i < 60 * FPS; i++) for (const p of m.step(1 / FPS) as Play[]) if (p.clip === clip && p.reason === 'fidget') return p.at;
  return Infinity;
};

describe('secondsToSeam (C4 to the seam)', () => {
  it('null when nothing waits', () => {
    const m = still();
    m.step(1);
    expect(m.secondsToSeam).toBeNull();
  });

  it('a directive on the base loop: the wall seconds to its seam, to the frame', () => {
    const m = still();
    for (let i = 0; i < 37; i++) m.step(1 / FPS); // off the seam
    m.direct({ kind: 'clip', clip: 'curious_tilt' });
    const said = m.secondsToSeam!, now = 37 / FPS;
    expect(said).toBeGreaterThan(0);
    expect(until(m, 'curious_tilt') - now).toBeCloseTo(said, 1);
  });

  it('after a pivot it waits for: the pivot\'s time, then the seam after it', () => {
    const m = still();
    for (let i = 0; i < 10; i++) m.step(1 / FPS);
    expect(m.turnTo(Math.PI / 2)).toBe(true);
    m.direct({ kind: 'clip', clip: 'curious_tilt' });
    const said = m.secondsToSeam!, now = 10 / FPS;
    expect(said).toBeGreaterThan(1); // a 90° pivot at the walk's 90°/s is a second, at least
    expect(until(m, 'curious_tilt') - now).toBeCloseTo(said, 1);
  });
});
