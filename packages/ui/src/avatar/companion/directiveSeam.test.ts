// Phase D integration: a directive that waited out a one-shot (a fidget) or a walk starts on the seam where it ends
// (the base pose it returns to), never a whole base loop later. The landing already did (the five reds); the film's day
// script showed the gap on a fidget: the sit step came during `look_around`, waited for its end at 17.3 s, then 8 s more.
import { describe, it, expect } from 'vitest';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { FLYER_HELD, flyerData } from './testkit/flyer.ts';

const FPS = 60;
const machine = () => {
  const m = new CompanionMachine(flyerData((c) => { delete (c.behaviour as { flight?: unknown }).flight; }), FLYER_HELD, seededRandom(1), { lift: null });
  m.setLife(false);
  return m;
};
const until = (m: CompanionMachine, done: (p: Play) => boolean, seconds = 30): Play | null => {
  for (let i = 0; i < seconds * FPS; i++) for (const p of m.step(1 / FPS)) if (done(p)) return p;
  return null;
};

describe('a waiting directive starts where the move before it ends', () => {
  it('after a fidget: on the fidget\'s last seam', () => {
    const m = machine();
    m.start();
    m.direct({ kind: 'clip', clip: 'curious_tilt' });
    const first = until(m, (p) => p.reason === 'fidget')!;
    m.step(0.5);
    m.direct({ kind: 'clip', clip: 'look_around' });
    const next = until(m, (p) => p.clip === 'look_around')!;
    expect(next.at).toBeCloseTo(first.at + FLYER_HELD.get('curious_tilt')!, 6);
  });

  it('after a walk: where the walk stops', () => {
    const m = machine();
    m.start();
    m.direct({ kind: 'walkTo', x: 0.5, z: 0 });
    until(m, (p) => p.reason === 'walk');
    m.step(0.2);
    m.direct({ kind: 'clip', clip: 'look_around' });
    // The walk's stop hands straight to the waiting clip (as a landing does): no return to the base loop in between.
    const next = until(m, (p) => p.reason !== 'walk')!;
    expect(next).toMatchObject({ clip: 'look_around', reason: 'fidget', atSeam: true });
  });
});
