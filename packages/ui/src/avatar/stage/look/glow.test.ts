// Lamps that stay lit (SCENE_MANIFEST § The glow mark): on a world with marked meshes (an inline fixture: no world V1
// ships carries the mark), only the meshes that carry the `_glow` attribute are patched (their own material: the fixture
// shares one, as the desk nook did), a lamp face keeps its
// baked colour at every hour, and a night face comes up as the tint darkens (uNight from the tint's luminance against
// the world's darkest key).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { glowUniforms, nightAmount, patchGlow } from './glow.ts';
import { tintAt } from './tint.ts';
import { libraryWorld } from '../worlds.testkit.ts';

/** The Stone world's day (its tint keys run from a white noon to a blue night). */
const stone = () => libraryWorld('obs_stage_stone');
/** A world's geometry with the mark, as the desk nook carried it: a lamp (lamp faces only, 1), a wall (night faces, 0.5,
 *  and unlit faces, 0) and a desk with no mark, all sharing one material. */
function markedWorld(): THREE.Group {
  const shared = new THREE.MeshBasicMaterial();
  const mesh = (name: string, glow: number[] | null) => {
    const g = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    if (glow) g.setAttribute('_glow', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position!.count }, (_, i) => glow[i % glow.length]!), 1));
    const m = new THREE.Mesh(g, shared); m.name = name; return m;
  };
  const scene = new THREE.Group();
  scene.add(mesh('Lamp', [1]), mesh('Wall', [0.5, 0]), mesh('Desk', null));
  return scene;
}

describe('the night amount', () => {
  it('0 in the brightest light, 1 at the world’s darkest key, rising as the tint darkens', () => {
    const keys = stone().lighting.tintKeys;
    expect(nightAmount(tintAt(keys, 13), keys)).toBeCloseTo(0, 6);
    const darkest = keys.reduce((a: { color: string; hour: number }, k: { color: string; hour: number }) => (luma(k.color) < luma(a.color) ? k : a));
    expect(nightAmount(tintAt(keys, darkest.hour), keys)).toBeCloseTo(1, 6);
    expect(nightAmount(tintAt(keys, 20), keys)).toBeGreaterThan(nightAmount(tintAt(keys, 17), keys));
    expect(nightAmount([1, 1, 1], undefined)).toBe(0);
  });
});

describe('patching a marked world', () => {
  it('only the meshes with the mark, each with its own material; the rest untouched', async () => {
    const scene = markedWorld();
    const before = new Map<THREE.Mesh, THREE.Material>();
    scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) before.set(m, m.material as THREE.Material); });
    const u = glowUniforms();
    const n = patchGlow(scene, u);
    expect(n).toBe(2); // Lamp, Wall
    for (const [mesh, was] of before) {
      const marked = !!mesh.geometry.getAttribute('_glow');
      if (marked) { expect(mesh.material).not.toBe(was); expect((mesh.material as THREE.Material).customProgramCacheKey()).toMatch(/glow/); }
      else expect(mesh.material).toBe(was);
    }
    // The shader the patch builds reads the mark and the two uniforms (the same objects the stage updates).
    const lamp = [...before.keys()].find((m) => m.name === 'Lamp')!;
    const shader = { vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader, uniforms: {} as Record<string, unknown> };
    (lamp.material as THREE.Material).onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toMatch(/attribute float _glow;[\s\S]*vGlow = _glow;/);
    expect(shader.fragmentShader).toMatch(/uniform vec3 uTint;[\s\S]*uniform float uNight;/);
    expect(shader.fragmentShader).toMatch(/vGlow > 0\.75[\s\S]*vGlow > 0\.25/);
    expect(shader.uniforms.uTint).toBe(u.uTint);
    expect(shader.uniforms.uNight).toBe(u.uNight);
    // A mesh with night faces blends (they fade in), so its material is transparent; one with lamp faces only does not.
    for (const mesh of before.keys()) {
      const a = mesh.geometry.getAttribute('_glow');
      if (!a) continue;
      const night = Array.from(a.array as ArrayLike<number>).some((v) => v > 0.25 && v < 0.75);
      expect((mesh.material as THREE.Material).transparent).toBe(night);
    }
  });
});

const luma = (hex: string) => 0.2126 * parseInt(hex.slice(1, 3), 16) / 255 + 0.7152 * parseInt(hex.slice(3, 5), 16) / 255 + 0.0722 * parseInt(hex.slice(5, 7), 16) / 255;
