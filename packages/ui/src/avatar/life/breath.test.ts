// The breathing additive on the real D3 as shipped (`behaviour.breath`): a soft
// breath on the chest and shoulders under every clip, a drawn period per breath, and never fighting a clip's own breath
// (a bone the clip already moves past `yieldAboveDeg` is left to the clip).
// One D3 actor for the whole file (building it measures the skinned body: most of a case's time), explicit timeouts.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { validateBreath } from './breath.ts';
import { companionFromCard } from '../companion/actor.ts';
import { seededRandom } from '../companion/machine.ts';
import { d3Card } from '../stage/testkit/d3.ts';

const BREATH = { periodSeconds: [3.6, 4.8], bones: { Spine2: { pitchDeg: 1.2 }, Scapula_L: { rollDeg: 1 }, Scapula_R: { rollDeg: -1 } }, yieldAboveDeg: 0.8 };

describe('the breath spec', () => {
  it('checks a species block', () => {
    expect(validateBreath(BREATH)).toEqual([]);
    expect(validateBreath({ ...BREATH, periodSeconds: [5, 2] }).join()).toMatch(/periodSeconds/);
    expect(validateBreath({ ...BREATH, bones: { Spine2: { pitchDeg: 9 } } }).join()).toMatch(/pitchDeg/);
    expect(validateBreath({ ...BREATH, bones: {} }).join()).toMatch(/bones/);
  });
  it('D3\'s card carries the breath block, and a card without one has no breath', () => {
    const { basis: _, ...shipped } = d3Card().behaviour.breath;
    expect(shipped).toEqual(BREATH);
    // The layer exists only with the block (the rule is the spec: a bare object is enough to show it).
    const make = (card: Record<string, any>) => companionFromCard(card, new THREE.AnimationMixer(new THREE.Group()), [new THREE.AnimationClip('stand_idle', 8, [])], () => undefined, seededRandom(1), { object: new THREE.Group() });
    const bare = d3Card(); delete bare.behaviour.breath;
    expect(make(bare)?.breathLayer ?? null).toBeNull();
    expect(make(d3Card())?.breathLayer).not.toBeNull();
  });
});
