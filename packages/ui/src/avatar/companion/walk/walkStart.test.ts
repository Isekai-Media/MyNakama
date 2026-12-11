// Calm r2 N3 (phase D): the walk's pivot and the walk start on one seam. Round 2 showed the pivot at 2.576 s,
// then 8.0 s of standing facing the rock before the walk clip at 10.578 s, the stand loop's next seam: "turns to go,
// forgets, goes". The walk starts the moment its pivot ends, under every tempo, the card's own included.
import { describe, it, expect } from 'vitest';
import { CompanionMachine, seededRandom, type LifeTempo, type Play } from '../machine.ts';
import { FLYER_HELD, flyerData } from '../testkit/flyer.ts';

const FPS = 30;

/** Each life walk: when its pivot ended (the last turning frame before it) and when the walk clip started. */
function walkStarts(tempo: LifeTempo | null, seed: number, seconds = 900) {
  const m = new CompanionMachine(flyerData(), FLYER_HELD, seededRandom(seed), { lift: null });
  m.setTempo(tempo);
  const plays: Play[] = [m.start()];
  let lastTurning = -Infinity;
  const out: Array<{ pivotEnd: number; walk: number }> = [];
  for (let i = 0; i < seconds * FPS; i++) {
    const t = (i + 1) / FPS;
    const ps = m.step(1 / FPS);
    for (const p of ps) if (p.reason === 'walk' && lastTurning > -Infinity && p.at - lastTurning < 10) out.push({ pivotEnd: lastTurning, walk: p.at });
    plays.push(...ps);
    if (m.state.turning && m.state.mode !== 'walk') lastTurning = t;
    if (m.state.mode === 'walk') lastTurning = -Infinity;
  }
  return out;
}

describe('the walk\'s pivot and the walk on one seam (Calm r2 N3)', () => {
  for (const [name, tempo] of [['the card\'s own (Calm)', null], ['a tempo with gaps', { gapSeconds: [3, 6] }]] as const) {
    it(`${name}: every walk starts within a frame of its pivot's end, never a base loop later`, () => {
      const all = [1, 2, 3].flatMap((seed) => walkStarts(tempo as LifeTempo | null, seed));
      expect(all.length).toBeGreaterThanOrEqual(5);
      const waits = all.map((w) => w.walk - w.pivotEnd);
      expect(Math.max(...waits)).toBeLessThanOrEqual(2 / FPS + 1e-9);
    });
  }
});
