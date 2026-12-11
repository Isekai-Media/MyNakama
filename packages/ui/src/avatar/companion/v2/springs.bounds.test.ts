// Swap part 1 (Addendum 4 on the base set: "exaggerated physics is part of the standard"): a companion's spring profile
// is its manifest's `springs` block. Exaggerated values are allowed, and each is clamped to the engine's named safe
// bounds so no authored profile can explode a chain. A profile inside the bounds builds exactly as written (the shipped Fox).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ManifestSprings } from '@nakama/contracts/companion';
import { SPRING_BOUNDS, SPRING_DRAG, SPRING_FOLLOW, SPRING_GRAVITY, SPRING_MAX_STEPS, SPRING_RADIUS, SPRING_STIFFNESS, Springs } from './springs.ts';

const LIBRARY = new URL('../../../../../../library/', import.meta.url);
const manifest = (rel: string) => JSON.parse(readFileSync(new URL(rel, LIBRARY), 'utf8'));

/** A body with one straight chain of bones per name list, each bone 5 cm behind its parent. */
function rig(spec: ManifestSprings): { body: THREE.Object3D; bones: Record<string, THREE.Object3D> } {
  const body = new THREE.Object3D();
  const bones: Record<string, THREE.Object3D> = {};
  for (const ch of spec.chains) {
    let parent: THREE.Object3D = body;
    for (const name of ch.joints) {
      const b = bones[name] ?? new THREE.Bone();
      if (!bones[name]) { b.position.set(0, 0, -0.05); parent.add(b); bones[name] = b; }
      parent = b;
    }
  }
  for (const c of Object.values(spec.colliders ?? {})) if (!bones[c.joint]) { const b = new THREE.Bone(); body.add(b); bones[c.joint] = b; }
  body.updateMatrixWorld(true);
  return { body, bones };
}
const build = (spec: ManifestSprings) => { const { body, bones } = rig(spec); return { springs: new Springs(spec, bones, body), body }; };
const per = (v: number | number[] | undefined, i: number, d: number) => (Array.isArray(v) ? v[Math.min(i, v.length - 1)]! : v ?? d);

describe('the safe bounds are named, and the defaults sit inside them', () => {
  it('each bound is a [low, high] pair, low below high', () => {
    for (const [k, [lo, hi]] of Object.entries(SPRING_BOUNDS)) expect(lo, k).toBeLessThan(hi);
  });
  it('today\'s defaults are inside the bounds (a manifest that says nothing is unchanged)', () => {
    const inside = (k: keyof typeof SPRING_BOUNDS, v: number) => { const [lo, hi] = SPRING_BOUNDS[k]; expect(v, k).toBeGreaterThanOrEqual(lo); expect(v, k).toBeLessThanOrEqual(hi); };
    inside('stiffness', SPRING_STIFFNESS); inside('drag', SPRING_DRAG); inside('gravity', SPRING_GRAVITY); inside('radius', SPRING_RADIUS);
    inside('follow', SPRING_FOLLOW); inside('maxSteps', SPRING_MAX_STEPS);
  });
});

describe('a profile inside the bounds builds exactly as written', () => {
  it('the shipped Fox: every joint\'s stiffness, drag, gravity, radius and limit are its manifest\'s', () => {
    const spec = manifest('companions/ground-quadruped/fox/companion.json').springs as ManifestSprings;
    const { springs } = build(spec);
    expect(springs.chains.map((c) => c.name)).toEqual(spec.chains.map((c) => c.name));
    spec.chains.forEach((ch, ci) => {
      const got = springs.chains[ci]!;
      expect(got.follow).toBe(ch.follow ?? spec.follow ?? SPRING_FOLLOW);
      got.joints.forEach((j, i) => {
        expect([j.stiffness, j.drag, j.gravity, j.radius, j.limit]).toEqual([
          per(ch.stiffness, i, SPRING_STIFFNESS), per(ch.drag, i, SPRING_DRAG), per(ch.gravity, i, SPRING_GRAVITY), per(ch.radius, i, SPRING_RADIUS),
          ch.limit === undefined ? null : per(ch.limit, i, 0),
        ]);
      });
    });
  });
  it('the labelled fixture (exaggerated, still inside) builds as written', () => {
    const spec = JSON.parse(readFileSync(new URL('../fixtures/winged-quadruped/labelled/companion.json', import.meta.url), 'utf8')).springs as ManifestSprings;
    const tail = build(spec).springs.chains[0]!;
    expect(tail.joints.map((j) => j.stiffness)).toEqual([2.6, 1.8, 1.2]);
    expect(tail.joints.map((j) => j.drag)).toEqual([0.22, 0.22, 0.22]);
    expect(tail.follow).toBe(0.9);
  });
});

describe('a profile past the bounds is clamped to them, never refused', () => {
  const wild: ManifestSprings = {
    follow: 4, maxSteps: 50,
    chains: [{ name: 'tail', joints: ['T1', 'T2', 'T3'], stiffness: [80, -2, 3], drag: [0, 7, 0.5], gravity: [-9, 40, 1], radius: [3, -1, 0.02], limit: [999, -5, 30], wind: 9, follow: -1 }],
  };
  it('each value lands on its nearest bound; a value inside stays', () => {
    const { springs } = build(wild);
    const t = springs.chains[0]!;
    const B = SPRING_BOUNDS;
    expect(t.joints.map((j) => j.stiffness)).toEqual([B.stiffness[1], B.stiffness[0], 3]);
    expect(t.joints.map((j) => j.drag)).toEqual([B.drag[0], B.drag[1], 0.5]);
    expect(t.joints.map((j) => j.gravity)).toEqual([B.gravity[0], B.gravity[1], 1]);
    expect(t.joints.map((j) => j.radius)).toEqual([B.radius[1], B.radius[0], 0.02]);
    expect(t.joints.map((j) => j.limit)).toEqual([B.limit[1], B.limit[0], 30]);
    expect(t.wind).toBe(B.wind[1]);
    expect(t.follow).toBe(B.follow[0]);
  });
  it('the clamped profile stays finite and on its bone lengths at 30 and 60 fps through jerks and teleports', () => {
    for (const dt of [1 / 30, 1 / 60]) {
      const { springs, body } = build(wild);
      for (let f = 0; f < 600; f++) {
        body.position.x = Math.sin(f * 0.3) * 0.4; // a hard shake
        if (f === 300) body.position.y += 2; // a teleport
        body.rotation.y = f * 0.2;
        body.updateMatrixWorld(true);
        springs.step(dt);
      }
      for (const j of springs.chains[0]!.joints) {
        expect(Number.isFinite(j.tail.x + j.tail.y + j.tail.z), `dt ${dt}`).toBe(true);
        expect(j.o.quaternion.length()).toBeCloseTo(1, 6);
      }
    }
  });
});
