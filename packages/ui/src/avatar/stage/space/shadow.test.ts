// A shadow that reads (world's desktop note): on a flat stage, and on any surface above the camera's eye, the contact
// shadow is a screen-facing soft ellipse at the feet (a flat disc seen from below vanishes); below the eye it lies on the
// surface. A dark core reads on light backgrounds, a faint light rim on dark ones.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { shadowTexel, ContactShadow } from './shadow.ts';

describe('shadowTexel', () => {
  it('a dark core at the opacity, a faint light rim, nothing outside', () => {
    const core = shadowTexel(0, 0.35, 0.5), rim = shadowTexel(0.85, 0.35, 0.5), out = shadowTexel(1.01, 0.35, 0.5);
    expect(core.slice(0, 3)).toEqual([0, 0, 0]);
    expect(core[3]).toBeCloseTo(0.35, 6);
    expect(rim[0]).toBeGreaterThan(0.5); // light
    expect(rim[3]).toBeGreaterThan(0);
    expect(rim[3]).toBeLessThan(core[3]);
    expect(out[3]).toBe(0);
  });
  it('softer shadows fade earlier from the core', () => {
    expect(shadowTexel(0.5, 0.35, 0.9)[3]).toBeLessThan(shadowTexel(0.5, 0.35, 0.1)[3]);
  });
});

describe('ContactShadow (the mesh)', () => {
  it('screen-facing: identity rotation (the stage camera looks down -Z at pitch 0), an ellipse wider than tall', () => {
    const s = new ContactShadow();
    s.update({ x: 1, y: 2, z: 0, width: 0.8, billboard: true, opacity: 0.3, softness: 0.5 }, new THREE.Vector3(0, 0, 0));
    expect(s.mesh.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(s.mesh.scale.x).toBeGreaterThan(s.mesh.scale.y);
    expect(s.mesh.position.toArray()).toEqual([1, 2, expect.any(Number)]);
    expect(s.mesh.position.z).toBeLessThan(0); // just behind the feet: the body draws over it
  });
  it('lying on a surface: rotated flat', () => {
    const s = new ContactShadow();
    s.update({ x: 0, y: 0, z: 0, width: 0.8, billboard: false, opacity: 0.3, softness: 0.5 }, new THREE.Vector3());
    expect(s.mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 9);
  });
});
