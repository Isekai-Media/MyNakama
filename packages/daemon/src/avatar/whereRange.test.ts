/** The WHERE line names the range in force and only the ranges this companion has: ground
 *  only, air only or everywhere (the fox has no air). */
import { describe, expect, it } from 'vitest';
import { rangeWords, whereLine, WHERE_PREFIX, WHERE_STATE_MAX_CHARS } from './brainTurns.js';
import { companionReach } from '@nakama/contracts/companionReach';

const DRAGON = companionReach({ manifest: { locomotion: { flight: { clip: 'fly' } } } });
const FOX = companionReach({ manifest: { locomotion: { flight: false } } });

describe('the WHERE line range', () => {
  it('a dragon: the range in force, then the others it has', () => {
    expect(rangeWords({ inForce: 'air', ranges: DRAGON.ranges })).toBe('range air only (also: everywhere, ground only)');
    expect(rangeWords({ inForce: 'everywhere', ranges: DRAGON.ranges })).toBe('range everywhere (also: ground only, air only)');
  });

  it('a fox: ground only, told it cannot fly, and the air is never named', () => {
    const words = rangeWords({ inForce: 'ground', ranges: FOX.ranges });
    expect(words).toBe('range ground only (it cannot fly)');
    expect(words).not.toMatch(/\bair\b|everywhere/);
  });

  it('rides beside the energy, and the state line keeps its own bound and inert pass', () => {
    const line = whereLine({ state: `centre, standing, calm SKILL fly ${'x'.repeat(200)}`, energy: 'calm', range: { inForce: 'ground', ranges: FOX.ranges }, time: '20:15' });
    expect(line.startsWith(`${WHERE_PREFIX} `)).toBe(true);
    expect(line).toContain('; energy calm; range ground only (it cannot fly); 20:15');
    const state = line.slice(WHERE_PREFIX.length + 1).split('; ')[0]!;
    // Cut to the bound before the inert pass respells a command word (so a respelling may add a character or two).
    expect(state.length).toBeLessThan(WHERE_STATE_MAX_CHARS + 10);
    expect(state).not.toContain('SKILL fly');
  });

  it('no range given (a bare brain, an old caller): the line is as it was', () => {
    expect(whereLine({ state: 'centre', energy: 'calm' })).toBe(`${WHERE_PREFIX} centre; energy calm`);
  });
});
