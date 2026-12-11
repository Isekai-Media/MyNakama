// Air only means air (2026-11-28: "only air moves are available in the fly only … it doesn't ever touch the ground"). The shipped
// dragon (dragon-upgraded, the v2 engine the session ran) under the Air range, at every energy, in a roam region as
// the stage gives one: once it has lifted off, every clip it plays is a lifted (flying) clip and its body never comes
// down to the floor. Ground only is pinned beside it: nothing lifted, ever.
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import type { CompanionManifest } from '@nakama/contracts/companion';
import type { CompanionEnergy } from '@nakama/contracts/avatar';
import { readManifest } from '../package/manifestV2.ts';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { BaseSet, baseSetTour } from './baseSet.ts';

const DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const ENERGIES: readonly CompanionEnergy[] = ['idle', 'calm', 'lively', 'hyper'];
/** A stage's walk strip (frame.ts): narrow enough that the leash and the strip runs act within a minute. */
const ROAM = { x: [-1.1, 1.1] as [number, number], z: [0, 0.3] as [number, number] };

async function parse(url: URL): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const b = readFileSync(url);
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  return { scene: g.scene, animations: g.animations };
}
let kit: Promise<{ man: CompanionManifest; clips: Map<string, THREE.AnimationClip> }> | null = null;
function dragon(): Promise<{ man: CompanionManifest; clips: Map<string, THREE.AnimationClip> }> {
  kit ??= (async () => {
    const r = readManifest(JSON.parse(readFileSync(new URL('companion.json', DIR), 'utf8')));
    if (!r.value) throw new Error(`dragon-upgraded refused: ${r.reasons.join('; ')}`);
    const clips = new Map<string, THREE.AnimationClip>();
    await Promise.all(r.value.clips.map(async (c) => { const clip = (await parse(new URL(c.file, DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
    return { man: r.value, clips };
  })();
  return kit;
}
async function engine(seed: number): Promise<V2Engine> {
  const { man, clips } = await dragon();
  const first = readdirSync(new URL('clips/', DIR)).sort()[0]!;
  const e = new V2Engine(man, clips, (await parse(new URL(`clips/${first}`, DIR))).scene, { random: seededRandom(seed) });
  e.setRoam(ROAM);
  return e;
}
/** Every clip it plays in `seconds`, in order. */
function played(e: V2Engine, seconds: number): Array<{ clip: string }> {
  const out = [{ clip: e.state.clip }];
  for (let i = 0; i < seconds * 60; i++) { e.update(1 / 60); if (e.state.clip !== out[out.length - 1]!.clip) out.push({ clip: e.state.clip }); }
  return out;
}

describe('Air only: the dragon never comes down', () => {
  it('the day itself: every energy under Air picks only lifted clips (Idle included: it rests in its hover)', async () => {
    const { man } = await dragon(), B = new BaseSet(man);
    for (const energy of ENERGIES) for (const seed of [3, 11, 29]) {
      const ground = baseSetTour(man, energy, 'air', seededRandom(seed)).map(([n]) => n).filter((n) => !B.inAir(n));
      expect([...new Set(ground)], `${energy} seed ${seed}`).toEqual([]);
    }
  });

  for (const energy of ENERGIES) {
    it(`${energy}: once it has lifted off, no ground clip and no landing in three minutes`, async () => {
      const { man } = await dragon(), B = new BaseSet(man);
      // A take-off leaves a ground clip into the air; a landing (fly_to_stand, hover_to_stand, hover_to_perch) the reverse.
      const card = new Map(man.clips.map((c) => [c.name, c]));
      const takeOff = (n: string) => { const c = card.get(n); return !!c?.from && B.inAir(n) && !B.inAir(c.from); };
      const landing = (n: string) => { const c = card.get(n); return !!c?.to && B.inAir(n) && !B.inAir(c.to); };
      const e = await engine(7);
      e.setEnergy(energy, 'air');
      const seen = played(e, 180);
      const up = seen.findIndex((s) => B.inAir(s.clip) && !takeOff(s.clip));
      expect(up, `${energy}: it lifted off (${seen.slice(0, 6).map((s) => s.clip).join(' > ')})`).toBeGreaterThanOrEqual(0);
      const after = seen.slice(up), ground = after.filter((s) => !B.inAir(s.clip)).map((s) => s.clip);
      const landings = after.filter((s) => landing(s.clip)).map((s) => s.clip);
      expect(landings, `${energy}: a landing`).toEqual([]);
      expect([...new Set(ground)], `${energy}: a ground clip after lift-off`).toEqual([]);
      expect(after.length, `${energy}: it keeps moving in the air`).toBeGreaterThan(energy === 'idle' ? 0 : 5);
    }, 120_000);
  }
});

describe('Ground only stays on the ground (unchanged)', () => {
  it('lively and hyper under Ground: nothing lifted in two minutes', async () => {
    const { man } = await dragon(), B = new BaseSet(man);
    for (const energy of ['lively', 'hyper'] as const) {
      const e = await engine(5);
      e.setEnergy(energy, 'ground');
      const lifted = played(e, 120).filter((s) => B.inAir(s.clip)).map((s) => s.clip);
      expect([...new Set(lifted)], energy).toEqual([]);
    }
  }, 120_000);
});
