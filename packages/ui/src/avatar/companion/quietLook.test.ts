// Round 7 follow-on (review r6, animation's round 7 ask 3): Calm r6 00:10.5-00:26.5 stood plain `stand_idle` for 16 s,
// two whole stand loops, with no fidget drawn, so no look played where the review judged. Calm's own tempo now caps a quiet
// stand: past `quietLoops` plain loops at home with its gap still running, the seam plays one of `quietLooks`. The gap
// runs on through the look, so the cadence of its other moves holds: a look, not a busier dragon. Pinned on the
// flyer fixture.
import { describe, it, expect } from 'vitest';
import { CompanionMachine, seededRandom, type LifeTempo, type Play } from './machine.ts';
import { validateDirector } from '../director/directorSpec.ts';
import { flyerData, FLYER_HELD } from './testkit/flyer.ts';

const FPS = 30;

describe('the quiet look, pure (the flyer fixture)', () => {
  const held = new Map([...FLYER_HELD, ['look_around', 4]]);
  const fixture = () => flyerData((c) => {
    c.behaviour.fidgets = [{ clip: 'curious_tilt', weight: 1 }, { clip: 'look_around', weight: 1 }] as typeof c.behaviour.fidgets;
    delete (c.behaviour as { flight?: unknown }).flight;
    delete (c.behaviour as { walk?: unknown }).walk;
  });
  const run = (tempo: LifeTempo, seconds: number, seed = 1) => {
    const m = new CompanionMachine(fixture(), held, seededRandom(seed), { lift: null });
    m.setTempo(tempo);
    m.start();
    const plays: Array<Play & { t: number }> = [];
    for (let i = 0; i < seconds * FPS; i++) for (const p of m.step(1 / FPS)) plays.push({ ...p, t: (i + 1) / FPS });
    return plays;
  };

  it('a gap longer than one loop plays the look at the first seam, and the next draw keeps the gap it had', () => {
    // The fixture's stand loop is 4 s. A 30 s gap: without the cap, nothing for seven loops; with it, the look at the
    // first seam (4 s), then the stand again.
    const gap: LifeTempo = { gapSeconds: [30, 30] };
    expect(run(gap, 20).filter((p) => p.reason === 'fidget')).toEqual([]);
    const plays = run({ ...gap, quietLoops: 1, quietLooks: ['look_around'] }, 40);
    const first = plays.find((p) => p.reason === 'fidget');
    expect(first?.clip).toBe('look_around');
    expect(first!.t).toBeLessThan(4.5);
    // The gap ran on through the look (one look per gap): the next draw comes at the first seam past 30 s, never a
    // fresh 30 s later, and no second look before it.
    const next = plays.find((p) => p.t > first!.t + 0.5 && p.reason === 'fidget');
    expect(next, plays.map((p) => `${p.t.toFixed(1)} ${p.clip}`).join(' | ')).toBeDefined();
    expect(next!.t).toBeGreaterThanOrEqual(30);
    expect(next!.t).toBeLessThan(30 + 4 + 0.5);
  });

  it('a gap that ends inside the first loop draws as before (no look of its own)', () => {
    const plays = run({ gapSeconds: [2, 2], quietLoops: 1, quietLooks: ['look_around'] }, 9, 3);
    const unquiet = run({ gapSeconds: [2, 2] }, 9, 3);
    expect(plays.map((p) => p.clip)).toEqual(unquiet.map((p) => p.clip));
  });

  it('the director refuses a quiet stand that is not whole loops or names no look', () => {
    const at = (calm: Record<string, unknown>) => validateDirector({ energy: { calm } }).join();
    expect(at({ quietLoops: 1, quietLooks: ['look_around'] })).toBe('');
    expect(at({ quietLoops: 0 })).toMatch(/quietLoops/);
    expect(at({ quietLoops: 1.5 })).toMatch(/quietLoops/);
    expect(at({ quietLooks: [] })).toMatch(/quietLooks/);
    expect(at({ quietLooks: 'look_around' })).toMatch(/quietLooks/);
  });

  it('never the look that played last, and nothing when no look is held', () => {
    const plays = run({ gapSeconds: [30, 30], quietLoops: 1, quietLooks: ['look_around', 'curious_tilt'] }, 120);
    const fidgets = plays.filter((p) => p.reason === 'fidget').map((p) => p.clip);
    for (let i = 1; i < fidgets.length; i++) expect(fidgets[i]).not.toBe(fidgets[i - 1]);
    expect(run({ gapSeconds: [30, 30], quietLoops: 1, quietLooks: ['no_such_clip'] }, 20).filter((p) => p.reason === 'fidget')).toEqual([]);
  });
});
