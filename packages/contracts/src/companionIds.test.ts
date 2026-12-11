import { describe, expect, it } from 'vitest';
import { RENAMED_COMPANION_IDS, RENAMED_COMPANION_RELS, currentCompanionId, currentCompanionRel } from './companionIds.js';

describe('the old companion ids (the companion home, 2026-12-07)', () => {
  it('a saved dragon-upgraded and a saved darkfox read as dragon and fox', () => {
    expect(currentCompanionId('dragon-upgraded')).toBe('dragon');
    expect(currentCompanionId('darkfox')).toBe('fox');
  });

  it('a current id, an unknown id, null and undefined come back as given', () => {
    for (const id of ['dragon', 'fox', 'd3', 'owl', '']) expect(currentCompanionId(id)).toBe(id);
    expect(currentCompanionId(null)).toBeNull();
    expect(currentCompanionId(undefined)).toBeUndefined();
  });

  it('never reads an inherited key as a rename', () => {
    expect(currentCompanionId('toString')).toBe('toString');
    expect(currentCompanionId('__proto__')).toBe('__proto__');
  });

  it('family-qualified paths move to the new folders, with or without companions/ and a file after', () => {
    expect(currentCompanionRel('winged-quadruped/dragon-upgraded')).toBe('winged-quadruped/dragon');
    expect(currentCompanionRel('companions/ground-quadruped/darkfox/companion.json')).toBe('companions/ground-quadruped/fox/companion.json');
    expect(currentCompanionRel('companions/winged-quadruped/dragon-upgraded/clips/idle.glb')).toBe('companions/winged-quadruped/dragon/clips/idle.glb');
  });

  it('any other path comes back unchanged', () => {
    for (const rel of ['companions/ground-quadruped/fox/companion.json', 'worlds/darkfox/scene.json', 'darkfox', 'a/b/c/d', ''])
      expect(currentCompanionRel(rel)).toBe(rel);
  });

  it('the two maps agree: each renamed folder ends in its renamed id', () => {
    for (const [from, to] of Object.entries(RENAMED_COMPANION_RELS)) {
      expect(RENAMED_COMPANION_IDS[from.split('/')[1]!]).toBe(to.split('/')[1]);
      expect(from.split('/')[0]).toBe(to.split('/')[0]);
    }
    expect(Object.isFrozen(RENAMED_COMPANION_IDS) && Object.isFrozen(RENAMED_COMPANION_RELS)).toBe(true);
  });
});
