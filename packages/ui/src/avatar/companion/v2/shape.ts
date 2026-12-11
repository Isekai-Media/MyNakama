/**
 * The two load-time looks of a companion (the authoring pipeline's kit.js, ported): `exaggerate` makes every clip's turn of the listed
 * joints away from the rest pose `amount` times larger, once, when the clips load (the same rule on every key, so loops
 * still close and transitions still meet; a clip that carries a prop is left alone, the hand must reach the ball).
 * `shading: toon` draws the model's own colour under banded light with an ink outline (the same skin drawn again inside
 * out, pushed out along its normals).
 */
import * as THREE from 'three';
import type { ManifestClip, ManifestExaggerate, ManifestShading } from '@nakama/contracts/companion';

/** The toon defaults: the light's bands, the ink, the outline's width (metres; 0: none). */
const TOON_BANDS: readonly number[] = [0.6, 0.82, 1];
const TOON_INK = '#1c1018';
const TOON_OUTLINE_M = 0.0022;

/**
 * The clips with the listed joints' turns scaled; a clip that changes is a copy (the caller's clips are never written).
 * `rest` is each joint's rest rotation in its parent (the model as loaded, before any clip plays).
 */
export function exaggerateClips(clips: ReadonlyMap<string, THREE.AnimationClip>, meta: readonly ManifestClip[], spec: ManifestExaggerate, rest: (joint: string) => THREE.Quaternion | null): Map<string, THREE.AnimationClip> {
  const out = new Map(clips);
  if (!spec.amount || spec.amount === 1) return out;
  const k = spec.amount, inv = new THREE.Quaternion(), q = new THREE.Quaternion(), last = new THREE.Quaternion(), ax = new THREE.Vector3();
  for (const m of meta) {
    const src = clips.get(m.name);
    if (m.prop || !src) continue;
    const clip = src.clone();
    let changed = false;
    for (const tr of clip.tracks) {
      const [bn, prop] = tr.name.split('.');
      const r = bn ? rest(bn) : null;
      if (prop !== 'quaternion' || !bn || !spec.joints.includes(bn) || !r) continue;
      inv.copy(r).invert();
      const v = tr.values;
      for (let i = 0; i < v.length; i += 4) {
        q.fromArray(v, i).premultiply(inv);
        if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        const ang = 2 * Math.acos(Math.min(1, q.w)), sn = Math.sqrt(1 - Math.min(1, q.w * q.w));
        if (sn > 1e-6) { ax.set(q.x / sn, q.y / sn, q.z / sn); q.setFromAxisAngle(ax, ang * k); }
        q.premultiply(r);
        if (i && q.dot(last) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        last.copy(q); q.toArray(v, i);
      }
      changed = true;
    }
    if (changed) out.set(m.name, clip);
  }
  return out;
}

/** The model's skin made toon: its material swapped, and the ink hull added beside it. Returns the light's gradient (the face patches share it). */
export function toonify(mesh: THREE.SkinnedMesh, sh: ManifestShading): { gradient: THREE.DataTexture; hull: THREE.SkinnedMesh | null } {
  const bands = sh.bands ?? TOON_BANDS, d = new Uint8Array(bands.map((v) => Math.round(v * 255)));
  const gradient = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
  gradient.minFilter = gradient.magFilter = THREE.NearestFilter; gradient.needsUpdate = true;
  const src = mesh.material as THREE.MeshStandardMaterial;
  mesh.material = new THREE.MeshToonMaterial({ map: src.map, gradientMap: gradient, side: src.side });
  const w = sh.outline ?? TOON_OUTLINE_M;
  let hull: THREE.SkinnedMesh | null = null;
  if (w > 0) {
    const ink = new THREE.MeshBasicMaterial({ color: new THREE.Color(sh.ink ?? TOON_INK), side: THREE.BackSide });
    ink.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n\ttransformed += normalize( normal ) * ${w.toFixed(5)};`); };
    hull = new THREE.SkinnedMesh(mesh.geometry, ink);
    hull.name = 'toon:ink';
    hull.bind(mesh.skeleton, mesh.bindMatrix);
    hull.position.copy(mesh.position); hull.quaternion.copy(mesh.quaternion); hull.scale.copy(mesh.scale);
    hull.frustumCulled = false;
    mesh.parent?.add(hull);
  }
  return { gradient, hull };
}
