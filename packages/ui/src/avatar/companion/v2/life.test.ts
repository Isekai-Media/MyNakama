// Port S4, the small life on top of the clip: look-at turns the head toward a point and gives up behind it; the springs
// swing the tail round the clip's pose within their limits and leave it exactly the clip's when switched off (the S9 A/B);
// wind and colliders reach a chain; sway and exaggerate change only what they name; toon shading dresses the skin.
// Each layer is measured against a twin engine (same seed) without it.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CompanionManifest, ManifestSprings } from '@nakama/contracts/companion';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { exaggerateClips, toonify } from './shape.ts';
import { foxClips, foxModel, foxSkeleton } from './testkit.ts';

const STEP = 1 / 60;
/** D3 upgraded's tail chain, as the authoring pipeline's manifest writes it (dragon-upgraded/companion.json `springs`). */
const D3_TAIL: ManifestSprings = { floor: 0, follow: 0.85, chains: [{ name: 'tail', joints: ['Tail2', 'Tail3', 'Tail4'], end: [0, 0.235, -0.495], stiffness: [1.8, 1.3, 1], drag: 0.45, gravity: 0.08, radius: 0.03, limit: [5, 9, 13], floor: true }] };

async function engine(extra: Partial<CompanionManifest> = {}, opts: { springs?: boolean } = {}): Promise<V2Engine> {
  const { man, clips } = await foxClips();
  return new V2Engine({ ...man, ...extra }, clips, await foxSkeleton(), { random: seededRandom(3), ...opts });
}
const deg = (a: THREE.Quaternion, b: THREE.Quaternion) => THREE.MathUtils.radToDeg(a.angleTo(b));
const run = (es: V2Engine[], frames: number, each?: (f: number) => void) => { for (let f = 0; f < frames; f++) { each?.(f); for (const e of es) e.update(STEP); } };

describe('look-at', () => {
  it('turns the head toward a point within its limits, gives up behind it, and comes back to the clip when cleared', async () => {
    const e = await engine(), twin = await engine();
    e.setLookTarget({ x: 1, y: 0.3, z: 1.2 }); // ahead and to the left (x is the body's left)
    run([e, twin], 40);
    expect(e.look!.wantYaw).toBeGreaterThan(30);
    expect(e.look!.wantYaw).toBeLessThanOrEqual(55);
    expect(deg(e.pose.bones.Head!.quaternion, twin.pose.bones.Head!.quaternion)).toBeGreaterThan(5);
    e.setLookTarget({ x: 0, y: 0.3, z: -4 }); // behind: too far round
    run([e, twin], 1);
    expect(e.look!.wantYaw).toBe(0);
    e.setLookTarget(null);
    run([e, twin], 120);
    expect(deg(e.pose.bones.Head!.quaternion, twin.pose.bones.Head!.quaternion)).toBeLessThan(0.1);
  }, 30_000);
});

describe('springs', () => {
  it('swing the tail round the clip pose within each joint\'s limit; off, the tail is exactly the clip\'s', async () => {
    // `plain` has no springs at all: the shipped fox carries its own profile since package 1.1.0 (base set Addendum 4).
    const sprung = await engine({ springs: D3_TAIL }), off = await engine({ springs: D3_TAIL }, { springs: false }), plain = await engine({ springs: undefined });
    expect(sprung.springs!.count).toBe(3);
    sprung.springs!.measure = true;
    let most = 0;
    run([sprung, off, plain], 600, () => {
      most = Math.max(most, deg(sprung.pose.bones.Tail4!.quaternion, plain.pose.bones.Tail4!.quaternion));
      for (const j of ['Tail2', 'Tail3', 'Tail4']) expect(off.pose.bones[j]!.quaternion.equals(plain.pose.bones[j]!.quaternion), j).toBe(true);
    });
    expect(most).toBeGreaterThan(0.5); // the tail carries weight on the tour's walks and turns
    const peaks = sprung.springs!.chains[0]!.joints.length;
    expect(peaks).toBe(3);
    expect(sprung.springs!.chains[0]!.peak).toBeLessThanOrEqual(13 + 1e-3); // the tip's limit, degrees from the clip pose
    expect(off.physics).toBe(false);
    off.setPhysics(true);
    expect(off.physics).toBe(true);
  }, 60_000);

  it('the wind and a collider each reach a chain', async () => {
    const ear = { name: 'ear', joints: ['Ear_L'], stiffness: 0.3, drag: 0.2 };
    const calm = await engine({ springs: { chains: [ear] } }), windy = await engine({ springs: { wind: { strength: 3 }, chains: [{ ...ear, wind: 1 }] } });
    run([calm, windy], 90);
    expect(deg(calm.pose.bones.Ear_L!.quaternion, windy.pose.bones.Ear_L!.quaternion)).toBeGreaterThan(1);
    const tail = { name: 'tail', joints: ['Tail4'], end: [0, 0.235, -0.495] as [number, number, number], stiffness: 0.2, gravity: 2 };
    const free = await engine({ springs: { chains: [tail] } });
    const blocked = await engine({ springs: { colliders: { rump: { joint: 'Root', shape: 'sphere', at: [-0.02, 0.05, -0.39], radius: 0.05 } }, chains: [{ ...tail, colliders: ['rump'] }] } });
    // the tail falls past the rump: the free tip swings through the sphere's reach, the blocked one is pushed out of it
    const centre = () => blocked.springs!.colliders.rump!.wa, tip = (e: V2Engine) => e.springs!.chains[0]!.joints[0]!.tail;
    let parted = 0, freeNearest = Infinity, blockedNearest = Infinity;
    run([free, blocked], 90, (f) => {
      if (!f) return;
      parted = Math.max(parted, deg(free.pose.bones.Tail4!.quaternion, blocked.pose.bones.Tail4!.quaternion));
      freeNearest = Math.min(freeNearest, tip(free).distanceTo(centre()));
      blockedNearest = Math.min(blockedNearest, tip(blocked).distanceTo(centre()));
    });
    expect(parted).toBeGreaterThan(1);
    expect(blockedNearest).toBeGreaterThan(freeNearest);
  }, 60_000);
});

describe('sway, exaggerate and toon shading', () => {
  it('sway moves the spine on top of the clip; an amount of 0 leaves it the clip\'s', async () => {
    const sway = await engine({ sway: { amount: 1 } }), none = await engine({ sway: { amount: 0 } }), plain = await engine();
    run([sway, none, plain], 60);
    expect(deg(sway.pose.bones.Spine2!.quaternion, plain.pose.bones.Spine2!.quaternion)).toBeGreaterThan(0.5);
    expect(none.pose.bones.Spine2!.quaternion.equals(plain.pose.bones.Spine2!.quaternion)).toBe(true);
  }, 30_000);

  it('exaggerate scales the named joints\' turns away from rest in a copy; prop clips and the source clips are untouched', async () => {
    const { man, clips } = await foxClips(), rest = await foxSkeleton();
    const restOf = (j: string) => (rest.getObjectByName(j) as THREE.Bone | undefined)?.quaternion.clone() ?? null;
    const before = Array.from(clips.get('stand')!.tracks.find((t) => t.name === 'Head.quaternion')!.values);
    const out = exaggerateClips(clips, man.clips, { amount: 2, joints: ['Head'] }, restOf);
    const head = (c: THREE.AnimationClip) => c.tracks.find((t) => t.name === 'Head.quaternion')!.values;
    expect(Array.from(head(clips.get('stand')!))).toEqual(before);
    expect(out.get('stand')).not.toBe(clips.get('stand'));
    const r = restOf('Head')!, q = (v: ArrayLike<number>, i: number) => new THREE.Quaternion(v[i], v[i + 1], v[i + 2], v[i + 3]);
    const away = (v: ArrayLike<number>) => { let m = 0; for (let i = 0; i < v.length; i += 4) m = Math.max(m, q(v, i).angleTo(r)); return m; };
    expect(away(head(out.get('stand')!))).toBeCloseTo(2 * away(before), 3);
    const prop = man.clips.find((c) => c.prop)!;
    expect(out.get(prop.name)).toBe(clips.get(prop.name));
  }, 30_000);

  it('toon shading swaps the skin for banded light and adds the ink hull beside it', async () => {
    const model = await foxModel();
    const mesh = model.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh;
    const { gradient, hull } = toonify(mesh, { mode: 'toon', bands: [0.5, 1] });
    expect(mesh.material).toBeInstanceOf(THREE.MeshToonMaterial);
    expect(gradient.image.width).toBe(2);
    expect(hull?.parent).toBe(mesh.parent);
    expect(hull?.skeleton).toBe(mesh.skeleton);
  }, 30_000);
});
