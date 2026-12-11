// Travel per energy (phase D, item 13; H-F4, L-F10, H-F7): the life's walk, leg, drift and glide distances
// read C5 through the tempo (`walkDistance`, `legDistance`), falling back to the card's; and the walk's depth draw is
// biased across the stage, so a walk reads as travel on screen, not a step into the scene.
import { describe, it, expect } from 'vitest';
import { CompanionMachine, seededRandom, type LegNote, type LifeTempo } from './machine.ts';
import { FLYER_HELD, FLYER_LIFT, flyerData } from './testkit/flyer.ts';

const FPS = 30;

/** The life's walks over `seconds`: each from where it stood to where it came to rest. */
function walks(tempo: LifeTempo | null, seed: number, seconds = 1200) {
  const m = new CompanionMachine(flyerData(), FLYER_HELD, seededRandom(seed), { lift: null });
  m.setTempo(tempo);
  m.start();
  const out: Array<{ dx: number; dz: number; d: number }> = [];
  let from = { x: 0, z: 0 }, moving = false;
  for (let i = 0; i < seconds * FPS; i++) {
    m.step(1 / FPS);
    const p = m.placement;
    if (!moving && p.moving && m.state.mode === 'walk') from = { x: p.x, z: p.z };
    if (moving && !p.moving) out.push({ dx: p.x - from.x, dz: p.z - from.z, d: Math.hypot(p.x - from.x, p.z - from.z) });
    moving = p.moving && (m.state.mode === 'walk' || moving);
  }
  return out;
}

/** The legs the life flew over `seconds`. */
function legs(tempo: LifeTempo | null, seed: number, seconds = 1200): LegNote[] {
  const m = new CompanionMachine(flyerData((c) => { c.behaviour.fidgets = [{ clip: 'curious_tilt', weight: 1 }]; delete (c.behaviour as { walk?: unknown }).walk; }), FLYER_HELD, seededRandom(seed), { lift: FLYER_LIFT });
  m.setTempo(tempo);
  m.start();
  const out: LegNote[] = [];
  for (let i = 0; i < seconds * FPS; i++) { m.step(1 / FPS); out.push(...m.takeLegs()); }
  return out;
}

const STRIDE = 0.24 * (2 / 3); // one walk cycle's travel: whole cycles round a drawn distance by at most half of it

describe('C5: the energy\'s travel distances', () => {
  it('walkDistance: the life\'s walks go the energy\'s distance (whole cycles of it), and the card\'s without one', () => {
    const long = walks({ walkDistance: [0.7, 0.8] }, 1);
    expect(long.length).toBeGreaterThanOrEqual(5);
    for (const w of long) expect(w.d).toBeGreaterThanOrEqual(0.7 - STRIDE / 2 - 1e-6);
    const card = walks(null, 1);
    expect(Math.min(...card.map((w) => w.d))).toBeLessThan(0.6); // the card's [0.3, 0.8] draws short walks too
  });

  it('legDistance: cruise legs, drifts and glides go the energy\'s distance, and the card\'s without one', () => {
    const far = legs({ legDistance: [0.9, 1.0] }, 2);
    const drifts = far.filter((l) => l.kind !== 'cruise'), cruises = far.filter((l) => l.kind === 'cruise');
    expect(far.length).toBeGreaterThanOrEqual(3);
    for (const l of drifts) expect(l.distance).toBeGreaterThanOrEqual(0.9 - 0.01);
    for (const l of cruises) expect(l.distance).toBeGreaterThanOrEqual(0.75); // whole 0.3 u cruise cycles, with the edges' ramps
    const card = legs(null, 2);
    expect(Math.min(...card.map((l) => l.distance))).toBeLessThan(0.8);
  });
});

describe('the walk\'s depth draw is biased across the stage', () => {
  it('on four seeds, a walk changes depth by under a fifth of its length, on average', () => {
    for (const seed of [1, 2, 3, 4]) {
      const w = walks(null, seed);
      expect(w.length).toBeGreaterThanOrEqual(5);
      const depthShare = w.reduce((s, x) => s + Math.abs(x.dz) / x.d, 0) / w.length;
      expect(depthShare, `seed ${seed}`).toBeLessThan(0.2);
    }
  });
});
