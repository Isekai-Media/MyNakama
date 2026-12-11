// Card B3: the energy "any" — the picker that makes it a real value. It plays one level at a time, starts on the level
// in force (nothing jumps at the word), moves to another level by itself after that level's dwell, and never repeats
// the level it plays, so the mood is never a loop.
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../companion/machine.ts';
import { ENERGIES } from '../../director/directorSpec.ts';
import { ANY_DWELL_S, ANY_ENERGY, ANY_ENERGY_WORDS, ANY_SPREAD, EnergyPicker } from './anyEnergy.ts';

const STEP = 0.5;

describe('B3: EnergyPicker, the "any" energy', () => {
  it('is off until started, and off again once stopped', () => {
    const p = new EnergyPicker(seededRandom(1));
    expect(p.on).toBe(false);
    expect(p.update(1000)).toBeNull();
    p.start('lively');
    expect(p.on).toBe(true);
    expect(p.playing).toBe('lively');
    p.stop();
    expect(p.on).toBe(false);
    expect(p.playing).toBeNull();
  });

  it('starts on the level in force and holds it for at least that level\'s shortest dwell', () => {
    const p = new EnergyPicker(seededRandom(2));
    p.start('lively');
    const min = ANY_DWELL_S.lively * (1 - ANY_SPREAD);
    for (let t = 0; t + STEP < min; t += STEP) expect(p.update(STEP)).toBeNull();
    expect(p.playing).toBe('lively');
  });

  it('picks another level by itself within the longest dwell, never the one it plays', () => {
    for (const from of ENERGIES) {
      const p = new EnergyPicker(seededRandom(ENERGIES.indexOf(from) + 7));
      p.start(from);
      let picked: string | null = null, t = 0;
      while (!picked && t <= ANY_DWELL_S[from] * (1 + ANY_SPREAD) + STEP) { picked = p.update(STEP); t += STEP; }
      expect(picked, `never left ${from}`).not.toBeNull();
      expect(picked).not.toBe(from);
      expect(ENERGIES).toContain(picked);
    }
  });

  it('over a long stream visits every level, each change to a different level, never a fixed loop', () => {
    const p = new EnergyPicker(seededRandom(11));
    p.start('calm');
    const seen: string[] = ['calm'];
    for (let t = 0; t < 6 * 3600; t += STEP) { const n = p.update(STEP); if (n) seen.push(n); }
    expect(new Set(seen)).toEqual(new Set(ENERGIES));
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
    // Not a cycle: the run of the first eight picks does not repeat as the next eight.
    expect(seen.slice(8, 16).join()).not.toBe(seen.slice(0, 8).join());
  });

  it('its words name the levels, so the book line reads as an energy', () => {
    expect(ANY_ENERGY).toBe('any');
    expect(`energy ${ANY_ENERGY}: ${ANY_ENERGY_WORDS}`).toMatch(/\bany\b[^\n]*\b(idle|calm|lively|hyper)\b/);
  });
});
