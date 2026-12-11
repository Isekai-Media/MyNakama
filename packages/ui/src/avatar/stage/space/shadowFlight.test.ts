// The shadow follows the flier (part 2, E3; H-F8: the ring stayed put, the same size and darkness at every
// height, while the dragon hovered off to its right). In the air the contact shadow lies under the body's centre (its
// probe bones' centroid, which carries the root and the pose: in the profile hover the visible body sat about 0.1 u off
// the placement), and it shrinks and fades with the altitude (`shadowAloft`), smoothly from the ground (no pop at the
// take-off). On the ground nothing changes: under its feet, full size, full strength.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ContactShadow } from './shadow.ts';
import { SHADOW_ALOFT, shadowAloft } from '../host/stageView.ts';

describe('shadowAloft', () => {
  it('full on the ground; smaller and fainter as it climbs; never below its floor', () => {
    expect(shadowAloft(0, 1)).toEqual({ scale: 1, fade: 1 });
    let last = { scale: 1, fade: 1 };
    for (const alt of [0.2, 0.6, 1.2, 2, 2.9]) {
      const s = shadowAloft(alt, 1);
      expect(s.scale).toBeLessThan(last.scale); expect(s.fade).toBeLessThan(last.fade);
      last = s;
    }
    expect(shadowAloft(100, 1)).toEqual({ scale: SHADOW_ALOFT.minScale, fade: SHADOW_ALOFT.minFade });
    expect(shadowAloft(-1, 1)).toEqual({ scale: 1, fade: 1 });
  });
  it('measured in standing heights: a big companion\'s shadow fades over a longer climb', () => {
    expect(shadowAloft(1, 2).fade).toBeGreaterThan(shadowAloft(1, 1).fade);
  });
});

describe('ContactShadow: the fade and the light together', () => {
  it('its strength is the light times the fade, whichever came last', () => {
    const s = new ContactShadow();
    s.setLight(0.8);
    s.update({ x: 0, y: 0, z: 0, width: 1, billboard: true, opacity: 0.3, softness: 0.5, fade: 0.5 }, new THREE.Vector3());
    expect(s.mesh.material.opacity).toBeCloseTo(0.4, 9);
    s.setLight(0.6);
    expect(s.mesh.material.opacity).toBeCloseTo(0.3, 9);
    s.update({ x: 0, y: 0, z: 0, width: 1, billboard: true, opacity: 0.3, softness: 0.5 }, new THREE.Vector3()); // no fade: full
    expect(s.mesh.material.opacity).toBeCloseTo(0.6, 9);
  });
});
