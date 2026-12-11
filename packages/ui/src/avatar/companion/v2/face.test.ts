// Port S4, the face on the real Fox model: the patches are cut from its own skin, the jaw and the mouth follow the
// loudness and close at silence, the eyes blink on their timer, and the patches switch off (the S9 A/B) with the jaw
// still moving. A twin engine (same seed, silent) is the clip-only pose the jaw is measured against.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { FIRST_BLINK_S } from './face.ts';
import { foxClips, foxModel } from './testkit.ts';

const STEP = 1 / 60;
async function fox(opts: { patches?: boolean } = {}): Promise<V2Engine> {
  const { man, clips } = await foxClips();
  const e = new V2Engine(man, clips, await foxModel(), { random: seededRandom(7), ...opts });
  e.dress(new THREE.Texture()); // the atlas stands in: the patches need only its frames
  return e;
}
const jawTurnDeg = (a: V2Engine, b: V2Engine) => THREE.MathUtils.radToDeg(a.pose.bones.Jaw!.quaternion.angleTo(b.pose.bones.Jaw!.quaternion));
const patch = (e: V2Engine, name: string) => e.face!.patches.find((p) => p.name === name)!;

describe('the v2 face on the fox', () => {
  it('cuts its three patches from the model\'s own skin, each on its skeleton, hidden at rest', async () => {
    const e = await fox();
    expect(e.face!.patches.map((p) => p.name)).toEqual(['eye_L', 'eye_R', 'mouth']);
    for (const p of e.face!.patches) {
      expect(p.triangles, p.name).toBeGreaterThan(4);
      expect(p.mesh.skeleton).toBe((e.object.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh).skeleton);
      expect(p.mesh.visible).toBe(false);
    }
    expect(Object.keys(patch(e, 'mouth').frames)).toEqual(['half', 'open', 'o']);
    expect(e.facePatches).toBe(true);
  }, 30_000);

  it('opens the jaw and the mouth with the loudness, and shuts both at silence', async () => {
    const loud = await fox(), quiet = await fox();
    for (let f = 0; f < 30; f++) { loud.setLoudness(0.9); loud.update(STEP); quiet.update(STEP); }
    expect(loud.face!.level).toBeGreaterThan(0.85);
    expect(loud.face!.mouth).toBe('open');
    expect(patch(loud, 'mouth').mesh.visible).toBe(true);
    // the jaw turns by jaw.open (18°) times the level, on top of the clip
    expect(jawTurnDeg(loud, quiet)).toBeCloseTo(18 * loud.face!.level, 0);
    for (let f = 0; f < 90; f++) { loud.setLoudness(0); loud.update(STEP); quiet.update(STEP); }
    expect(loud.face!.level).toBeLessThan(0.001);
    expect(loud.face!.mouth).toBeNull();
    expect(patch(loud, 'mouth').mesh.visible).toBe(false);
    expect(jawTurnDeg(loud, quiet)).toBeLessThan(0.05);
  }, 30_000);

  it('a quiet level shows the half mouth, a rounded sound the o', async () => {
    const e = await fox();
    for (let f = 0; f < 40; f++) { e.setLoudness(0.3); e.update(STEP); }
    expect(e.face!.mouth).toBe('half');
    for (let f = 0; f < 40; f++) { e.setLoudness(0.6, true); e.update(STEP); }
    expect(e.face!.mouth).toBe('o');
  }, 30_000);

  it('blinks on its own: the eye patches show half, then closed, then hide again', async () => {
    const e = await fox(), trail: string[] = [];
    for (let f = 0; f < Math.ceil((FIRST_BLINK_S + 0.4) / STEP); f++) {
      e.update(STEP);
      const L = patch(e, 'eye_L');
      const now = L.mesh.visible ? Object.entries(L.frames).find(([, t]) => (L.mesh.material as THREE.MeshStandardMaterial).map === t)![0] : 'open';
      if (trail[trail.length - 1] !== now) trail.push(now);
    }
    expect(trail.slice(0, 5)).toEqual(['open', 'half', 'closed', 'half', 'open']); // the first blink, whole
    expect(e.face!.blinks).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it('the S9 A/B: patches off hide every patch while it speaks; the jaw still opens; back on, they draw again', async () => {
    const e = await fox({ patches: false }), quiet = await fox();
    expect(e.facePatches).toBe(false);
    for (let f = 0; f < 30; f++) { e.setLoudness(1); e.update(STEP); quiet.update(STEP); }
    expect(e.face!.patches.every((p) => !p.mesh.visible)).toBe(true);
    expect(jawTurnDeg(e, quiet)).toBeGreaterThan(15);
    e.setFacePatches(true);
    e.setLoudness(1); e.update(STEP);
    expect(patch(e, 'mouth').mesh.visible).toBe(true);
  }, 30_000);

  it('an emotion the manifest does not declare shows nothing (the fox declares none)', async () => {
    const e = await fox();
    expect(e.emote('happy')).toBe(false);
    expect(e.face!.emotion).toBeNull();
  }, 30_000);
});
