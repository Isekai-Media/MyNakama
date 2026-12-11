// The breath reads at 240 px (part 2, E3; L-F3: twelve frames 0.2 s apart identical to the eye). The
// species' breath (`behaviour.breath`) is sized for a companion seen large; on a small stage the engine scales it up by
// the companion's on-screen height (`breathGain`), and each energy sets its tempo (`BREATH_TEMPO`: Calm slower and
// shallower, Hyper quicker and deeper, never a pant). Measured on the real D3 on the OBS stage at 1920x1080, 240 px:
// what the breath alone moves on screen (with it against without it, at the top of a breath).
import { describe, it, expect } from 'vitest';
import { BREATH_MAX_GAIN, BREATH_READ_HEIGHT_PX, BREATH_TEMPO, PANT_FLOOR_S, breathGain } from './breath.ts';
import { d3Card } from '../stage/testkit/d3.ts';

describe('the breath\'s gain and tempo', () => {
  it('the gain grows as the companion shrinks on screen, from 1 at the read height to a ceiling', () => {
    expect(breathGain(BREATH_READ_HEIGHT_PX)).toBe(1);
    expect(breathGain(BREATH_READ_HEIGHT_PX * 3)).toBe(1); // large: the species' own breath
    expect(breathGain(240)).toBeCloseTo(BREATH_READ_HEIGHT_PX / 240, 9);
    expect(breathGain(40)).toBe(BREATH_MAX_GAIN);
    expect(breathGain(0)).toBe(BREATH_MAX_GAIN);
  });
  it('the energies: Calm slower than Lively slower than Hyper; Hyper\'s quickest breath is no pant', () => {
    expect(BREATH_TEMPO.calm.periodScale).toBeGreaterThan(BREATH_TEMPO.lively.periodScale);
    expect(BREATH_TEMPO.lively.periodScale).toBeGreaterThan(BREATH_TEMPO.hyper.periodScale);
    const [quickest] = d3Card().behaviour.breath.periodSeconds as [number, number];
    expect(quickest * BREATH_TEMPO.hyper.periodScale).toBeGreaterThanOrEqual(PANT_FLOOR_S);
  });
});
