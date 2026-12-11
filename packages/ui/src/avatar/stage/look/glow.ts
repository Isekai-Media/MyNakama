/**
 * Lamps that stay lit (docs/world/SCENE_MANIFEST.md § The glow mark): a world marks its glowing faces with
 * the `_GLOW` vertex attribute (three.js loads it as `_glow`): 1.0 a lamp, lit at every hour; 0.5 a night face (stars,
 * fireflies) that comes up as the tint darkens; 0 or absent an ordinary face. The stage tints the world by the time of
 * day (stageHost.ts multiplies each material's colour); this patch, on the marked meshes only, undoes that tint on a lamp
 * face (its baked colour) and fades a night face in by `uNight`. A world without the mark is never touched.
 */
import * as THREE from 'three';
import type { Rgb } from './tint.ts';

export interface GlowUniforms { uTint: { value: THREE.Color }; uNight: { value: number } }

export const glowUniforms = (): GlowUniforms => ({ uTint: { value: new THREE.Color(1, 1, 1) }, uNight: { value: 0 } });

const luma = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** A key's colour as tint.ts reads it (the hex's own values, no colour-space conversion: the tint multiplies them so). */
const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];

/**
 * How far into the night the light is (0..1): the tint's luminance between full light (0) and the world's darkest key
 * (1). No keys, or no key darker than white: 0.
 */
export function nightAmount(tint: Rgb, keys: Array<{ hour: number; color: string }> | undefined): number {
  if (!keys?.length) return 0;
  const darkest = Math.min(...keys.map((k) => luma(rgb(k.color))));
  if (darkest >= 1 - 1e-9) return 0;
  return Math.min(1, Math.max(0, (1 - luma(tint)) / (1 - darkest)));
}

const VERTEX_HEAD = 'attribute float _glow;\nvarying float vGlow;';
const FRAGMENT_HEAD = 'varying float vGlow;\nuniform vec3 uTint;\nuniform float uNight;';
// After the material's colour and the vertex colour: a lamp face takes its baked colour back (the tint undone), a night
// face too, faded in by uNight.
const FRAGMENT_GLOW = `
if (vGlow > 0.75) { diffuseColor.rgb /= max(uTint, vec3(1e-3)); }
else if (vGlow > 0.25) { diffuseColor.rgb /= max(uTint, vec3(1e-3)); diffuseColor.a *= uNight; }`;

/** Patch every mesh under `root` that carries the mark (its own copy of its material). Returns how many. */
export function patchGlow(root: THREE.Object3D, u: GlowUniforms): number {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const mark = mesh.isMesh ? mesh.geometry.getAttribute('_glow') : undefined;
    if (!mark) return;
    const night = Array.from(mark.array as ArrayLike<number>).some((v) => v > 0.25 && v < 0.75);
    const patch = (m: THREE.Material) => {
      const c = m.clone();
      c.onBeforeCompile = (shader) => {
        shader.uniforms.uTint = u.uTint;
        shader.uniforms.uNight = u.uNight;
        shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`).replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = _glow;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_GLOW}`);
      };
      c.customProgramCacheKey = () => 'nakama-glow';
      if (night) { c.transparent = true; c.depthWrite = true; }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(patch) : patch(mesh.material);
    n++;
  });
  return n;
}
