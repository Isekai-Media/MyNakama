// A flight re-aimed mid-cruise to a point a few centimetres ahead stops
// on that point, not ~6 cm past it. fly() keeps the cross's forward speed (engine.ts) and the body eased it out along its
// heading past the point the air route had already reached (body.ts moveActor); the carry is now kept to the plan's point.
// The real dragon, the engine alone (no stage), even and seeded uneven frames; a far aim, flown through its cross, is the control.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readManifest } from '../package/manifestV2.ts';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { AIR_AIM_TOL_M } from './air.ts';

const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const present = existsSync(new URL('companion.json', DRAGON_DIR));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };

let cache: Promise<{ man: ReturnType<typeof readManifest>['value'] & object; clips: Map<string, THREE.AnimationClip> }> | null = null;
function dragon() {
  return (cache ??= (async () => {
    const man = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
    const clips = new Map<string, THREE.AnimationClip>();
    await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
    return { man, clips };
  })());
}
async function engine() {
  const { man, clips } = await dragon();
  const first = readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!;
  const e = new V2Engine(man, clips, (await glb(new URL(`clips/${first}`, DRAGON_DIR))).scene, { random: seededRandom(5) });
  for (let i = 0; i < 30; i++) e.update(1 / 60);
  return e;
}

/** Even 60 fps frames, or seeded uneven ones (1/60 to 1/24 s, a 0.1 s hitch every 37th): the page's frames, not the authoring pipeline's. */
function frames(uneven: boolean): () => number {
  if (!uneven) return () => 1 / 60;
  const r = seededRandom(7);
  let n = 0;
  return () => (++n % 37 === 0 ? 0.1 : 1 / 60 + r() * (1 / 24 - 1 / 60));
}
const CRUISE = 0.8, FAR = 3;

/** Flies left at CRUISE toward a far point; with `ahead`, re-aims mid-cross that far ahead. The stop and the worst overshoot. */
async function flight(ahead: number | null, uneven: boolean) {
  const e = await engine(), dt = frames(uneven), x0 = e.state.x;
  expect(e.fly({ x: x0 - FAR, z: e.state.z, cruise: CRUISE, land: 0 })).toBe(true);
  let aim = x0 - FAR;
  if (ahead !== null) {
    for (let i = 0; i < 60 * 30 && !(Math.abs((e.height ?? 0) - CRUISE) < 1e-3 && e.state.x < x0 - 0.5); i++) e.update(dt());
    expect(e.state.x).toBeLessThan(x0 - 0.5); // mid-cross, flying left at speed
    aim = e.state.x - ahead;
    expect(e.fly({ x: aim, z: e.state.z, cruise: e.height ?? CRUISE, land: 0 })).toBe(true);
  }
  let past = 0;
  for (let i = 0; i < 60 * 40 && (e.flying || e.going); i++) { e.update(dt()); past = Math.max(past, aim - e.state.x); }
  expect(e.flying).toBe(false);
  return { stop: e.state.x, aim, past, y: e.height ?? 0 };
}

describe.skipIf(!present)('a flight re-aimed a few centimetres ahead mid-cruise stops on its aim (the real dragon)', () => {
  for (const uneven of [false, true]) {
    for (const ahead of [0.02, 0.058, 0.2]) {
      it(`${ahead} m ahead, ${uneven ? 'seeded uneven' : 'even 60 fps'} frames: it stops within AIR_AIM_TOL_M of the aim, never further past it`, { timeout: 120_000 }, async () => {
        const r = await flight(ahead, uneven);
        expect(r.y).toBe(0); // it came down
        expect(Math.abs(r.stop - r.aim)).toBeLessThanOrEqual(AIR_AIM_TOL_M);
        expect(r.past).toBeLessThanOrEqual(AIR_AIM_TOL_M);
      });
    }
    it(`the control, ${uneven ? 'seeded uneven' : 'even 60 fps'} frames: a far aim is flown through its cross and landed within AIR_AIM_TOL_M`, { timeout: 120_000 }, async () => {
      const r = await flight(null, uneven);
      expect(r.y).toBe(0);
      expect(Math.abs(r.stop - r.aim)).toBeLessThanOrEqual(AIR_AIM_TOL_M);
    });
  }
  it('names its tolerance: 1 cm', () => { expect(AIR_AIM_TOL_M).toBe(0.01); });
});
