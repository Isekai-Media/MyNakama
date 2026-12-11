import { COMPANION_MANIFEST_VERSION } from '@nakama/contracts/companion';
import { describe, expect, it } from 'vitest';
import type { SpeciesInfo } from '../api/species.ts';
import * as speciesLib from './species.ts';
import { birthStills, companionManifestRel, companionProps } from './species.ts';

const rel = (id: string) => `companions/ground-quadruped/${id}/companion.json`;
/** A companion as the daemon lists it since port S10, Part A: a manifest v2 folder, in no prop folder. */
const species = (id: string, egg: string[] | null = null): SpeciesInfo => ({
  id, propId: '', name: id, family: null, birth: egg ? { egg, hatchMs: 1500 } : null, thumbRel: null, description: null,
  manifest: COMPANION_MANIFEST_VERSION, manifestRel: rel(id),
});
const installed = [species('fox'), species('dragon')];
/** The old species package's prop folder, as the library still lists it until Part B (a prop of category companion). */
const RETIRED = ['d3'];

describe('companionProps', () => {
  it('swaps the scene\'s companion for the one in use, keeping every other prop; a companion goes by its own id', () => {
    expect(companionProps(['fox', 'ball'], { chosen: 'dragon', installed }, true)).toEqual(['dragon', 'ball']);
  });

  it('keeps the scene as it is when its companion is already the one in use', () => {
    expect(companionProps(['fox', 'ball'], { chosen: 'fox', installed }, true)).toEqual(['fox', 'ball']);
  });

  it('a standalone stage with no companion in its scene gets the one in use; a humanoid persona does not', () => {
    expect(companionProps(['ball'], { chosen: 'fox', installed }, true)).toEqual(['fox', 'ball']);
    expect(companionProps(['ball'], { chosen: 'fox', installed }, false)).toEqual(['ball']);
  });

  it('two companions in a scene become one, and the one in use is on the scene once', () => {
    expect(companionProps(['fox', 'dragon'], { chosen: 'fox', installed }, true)).toEqual(['fox']);
    expect(companionProps(['fox', 'ball', 'fox'], { chosen: 'fox', installed }, true)).toEqual(['fox', 'ball']);
  });

  it('nothing installed or nothing known: the scene is left alone', () => {
    expect(companionProps(['ball'], { chosen: null, installed: [] }, true)).toEqual(['ball']);
    expect(companionProps(['ball'], null, true)).toEqual(['ball']);
  });
});

/** Port S10, Part A: a scene saved while the old D3 was the companion still names its prop folder. */
describe('a saved scene that names the old species package', () => {
  it('standalone: the companion in use takes its place, and the old package is not on the scene', () => {
    expect(companionProps(['d3', 'ball'], { chosen: 'dragon', installed }, true, RETIRED)).toEqual(['dragon', 'ball']);
  });

  it('a humanoid persona\'s scene that had it as its companion gets the one in use too', () => {
    expect(companionProps(['d3', 'ball'], { chosen: 'fox', installed }, false, RETIRED)).toEqual(['fox', 'ball']);
  });

  it('beside a companion already on the scene it is simply dropped', () => {
    expect(companionProps(['d3', 'fox', 'ball'], { chosen: 'fox', installed }, true, RETIRED)).toEqual(['fox', 'ball']);
  });

  it('nothing installed or nothing known: it is dropped all the same, and every other prop stays', () => {
    expect(companionProps(['d3', 'ball'], { chosen: null, installed: [] }, true, RETIRED)).toEqual(['ball']);
    expect(companionProps(['d3', 'ball'], null, true, RETIRED)).toEqual(['ball']);
    expect(companionProps(['d3', 'ball'], null, false, RETIRED)).toEqual(['ball']);
  });
});

describe('birthStills', () => {
  it('a companion that ships an egg gives its four stills as asset URLs', () => {
    const s = species('owl', ['props/pkg-o/birth/egg-0.webp', 'props/pkg-o/birth/egg-1.webp', 'props/pkg-o/birth/egg-2.webp', 'props/pkg-o/birth/egg-3.webp']);
    expect(birthStills(s, (r) => `/asset?rel=${r}`)).toEqual({
      stills: ['/asset?rel=props/pkg-o/birth/egg-0.webp', '/asset?rel=props/pkg-o/birth/egg-1.webp', '/asset?rel=props/pkg-o/birth/egg-2.webp', '/asset?rel=props/pkg-o/birth/egg-3.webp'],
      hatchMs: 1500,
    });
  });

  it('one without an egg keeps the placeholder (every companion today: the list gives `birth: null`)', () => {
    expect(birthStills(species('fox'), (r) => r)).toBeNull();
    expect(birthStills(null, (r) => r)).toBeNull();
  });
});

describe('a companion\'s manifest', () => {
  const fox = installed[0]!;

  it('is where the daemon says, and only a path shaped like the companions folder is taken', () => {
    expect(companionManifestRel(fox)).toBe(rel('fox'));
    expect(companionManifestRel(null)).toBeNull();
    expect(companionManifestRel({ ...fox, manifestRel: undefined } as never)).toBeNull();
    for (const bad of ['props/d3/creature.json', 'companions/darkfox/companion.json', 'companions/a/b/c/companion.json', 'companions/../x/companion.json', 'companions/a/b/other.json', '/companions/a/b/companion.json', 'companions/a/b/companion.json?x=1', 7]) {
      expect(companionManifestRel({ ...fox, manifestRel: bad } as never)).toBeNull();
    }
  });

  it('an entry whose manifest version this build does not draw is not loaded from its path', () => {
    expect(companionManifestRel({ ...fox, manifest: undefined } as never)).toBeNull();
    expect(companionManifestRel({ ...fox, manifest: 1 } as never)).toBeNull();
    expect(companionManifestRel({ ...fox, manifest: 3 } as never)).toBeNull();
  });
});

/** Every companion is a manifest v2 one now, so nothing tells two kinds apart or marks one of them. */
describe('the helpers only the old species package needed', () => {
  it.each(['isV2Companion', 'stageId', 'companionLabel'])('%s is gone', (name) => {
    expect(name in speciesLib).toBe(false);
  });
});
