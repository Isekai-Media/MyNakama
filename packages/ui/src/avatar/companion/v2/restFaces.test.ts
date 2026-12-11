// At rest it faces the screen: after a walk that ends facing right, the fox and the dragon,
// on Idle and on Calm, turn back to the viewer with a turn over frames (no snap), and their rests stay facing it. The walk
// keeps its own facing to its end. Real manifests and clips, seeded.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CompanionEnergy } from '@nakama/contracts/avatar';
import { readManifest } from '../package/manifestV2.ts';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { FACE_WITHIN_RAD } from './body.ts';
import { foxClips, foxModel } from './testkit.ts';

const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };
async function dragon() {
  const man = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
  const clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const model = (await glb(new URL(`clips/${readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!}`, DRAGON_DIR))).scene;
  return { man, clips, model };
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const STEP = 1 / 30, VIEWER = { x: 0, y: 1, z: 6 };
const D = 180 / Math.PI;

describe('at rest it faces the screen', () => {
  for (const who of ['fox', 'dragon'] as const) for (const energy of ['idle', 'calm'] as CompanionEnergy[]) {
    it(`the ${who} on ${energy}: a walk ends facing right, then it turns to the viewer over frames and rests facing it`, async () => {
      const { man, clips, model } = who === 'fox' ? { ...(await foxClips()), model: await foxModel() } : await dragon();
      new THREE.Group().add(model);
      const e = new V2Engine(man, clips, model, { random: seededRandom(3) }), b = e.body;
      e.setViewer(VIEWER);
      e.setEnergy(energy, 'ground');
      const off = () => wrap(Math.atan2(VIEWER.x - b.actor.x, VIEWER.z - b.actor.z) - b.actor.yaw);
      // A told walk to the right: it keeps its own facing to its end.
      let arrived = false;
      e.goTo({ x: 1.2, z: 0, then: () => { arrived = true; } });
      for (let f = 0; f < 30 * 20 && !arrived; f++) e.update(STEP);
      expect(arrived).toBe(true);
      expect(Math.abs(off())).toBeGreaterThan(60 / D); // it ended facing right, about 100 degrees off the viewer
      // The life comes back. Its first rest turns it to the viewer, over frames (a walk or a move of the day keeps its own
      // facing), and every rest after faces it: a posture loop held a second or more is within the tolerance.
      e.hold(false);
      let yaw = b.actor.yaw, maxStep = 0, turning = 0, facedAt = -1, rest = 0, facing = 0, held = 0, clip = b.clipName;
      for (let f = 0; f < 30 * 45; f++) {
        e.update(STEP);
        const d = Math.abs(wrap(b.actor.yaw - yaw)); yaw = b.actor.yaw;
        if (facedAt < 0) { maxStep = Math.max(maxStep, d); if (d > 1e-4) turning++; if (Math.abs(off()) <= FACE_WITHIN_RAD) facedAt = f; }
        if (b.clipName !== clip) { clip = b.clipName; held = 0; } else held += STEP;
        const m = man.clips.find((c) => c.name === clip);
        if (m?.loop && m.kind === 'posture' && held >= 1) { rest++; if (Math.abs(off()) <= FACE_WITHIN_RAD) facing++; }
      }
      console.log(`REST-FACE ${who} ${energy}: faced at ${facedAt < 0 ? 'never' : (facedAt / 30).toFixed(2) + ' s'}, ${turning} turning frames, largest frame step ${(maxStep * D).toFixed(1)} deg; ${facing} of ${rest} rest frames face the viewer`);
      expect(facedAt).toBeGreaterThanOrEqual(0);
      expect(turning).toBeGreaterThanOrEqual(10); // a turn, not a snap
      expect(maxStep).toBeLessThan(20 / D);
      expect(rest).toBeGreaterThan(0);
      expect(facing / rest).toBeGreaterThanOrEqual(0.9);
    }, 120_000);
  }

  it('a hold that lands while it turns to the viewer drops the turn with its step: the life comes back clean (the film hide crash)', async () => {
    const { man, clips } = await foxClips(), model = await foxModel();
    new THREE.Group().add(model);
    const e = new V2Engine(man, clips, model, { random: seededRandom(3) }), b = e.body;
    e.setViewer(VIEWER);
    e.setEnergy('idle', 'ground');
    let arrived = false;
    e.goTo({ x: 1.2, z: 0, then: () => { arrived = true; } });
    for (let f = 0; f < 30 * 20 && !arrived; f++) e.update(STEP);
    e.hold(false);
    for (let f = 0; f < 30 && !b.tour.face; f++) e.update(STEP);
    expect(b.tour.face).not.toBeNull(); // mid-face
    e.hold(true); e.hold(false); // a told move and back: the tour starts its day again
    expect(() => { for (let f = 0; f < 30 * 10; f++) e.update(STEP); }).not.toThrow();
    expect(b.turnScale).toBe(1); // no turn clip plays at rest, and no turn's scale is left over
  }, 120_000);
});
