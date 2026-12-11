// Air only holds (card B1, the Dev Suite's `body-air-only-holds`; 2026-11-29 on air only: "it looks like you're
// trying to stay up in the air but … it's going from like hover to fly forward but then you're going back to the
// ground"). The journey's own order on the stone stage the harness runs, through the stage host and the move lane as
// the renderer takes them: lively everywhere, `SKILL center` (a told place, held until told), twelve seconds of life,
// then the Air range. Within fifteen seconds it is in the air; from then on no clip it plays is a ground clip (a
// landing, a stand, a walk, a turn on its feet); the hover and the forward flight do not swap frame by frame; and the
// same range again changes nothing. Round 2 (on the face cam's no-go): a told place's flight still on its way when the
// Air range comes ends in the hover, not on its feet, and a short strip neither cuts every flight nor flies 0.2 s hops.
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import type { CompanionManifest, ManifestClip } from '@nakama/contracts/companion';
import { SKILL_BOOK, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import { readManifest } from '../package/manifestV2.ts';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { obsPresenter } from '../../stage/presenters/obsPresenter.ts';
import { StageHost } from '../../stage/host/stageHost.ts';
import { FPS, PICTURE, command } from '../../stage/host/marksV2.testkit.ts';

const DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const WORLD = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_stone/scene.json', import.meta.url), 'utf8'));
const PICTURES = [PICTURE, { widthPx: 1280, heightPx: 720 }, { widthPx: 960, heightPx: 540 }] as const; // the last is the harness's headless page
/** A bounce (hover, forward flight, hover again, or the other way) this soon is the visible flicker (hundreds in 46 s before the fix; at most one, in 3 of 120 runs, after); a flight's own rests last a second or more, and a road passing through the forward flight for a frame is not a bounce. */
const QUICK_SWAP_S = 0.25;
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

async function parse(url: URL): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const b = readFileSync(url);
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  return { scene: g.scene, animations: g.animations };
}
let kit: Promise<{ man: CompanionManifest; clips: Map<string, THREE.AnimationClip>; skeleton: () => Promise<THREE.Object3D> }> | null = null;
function dragon() {
  kit ??= (async () => {
    const r = readManifest(JSON.parse(readFileSync(new URL('companion.json', DIR), 'utf8')));
    if (!r.value) throw new Error(`dragon-upgraded refused: ${r.reasons.join('; ')}`);
    const clips = new Map<string, THREE.AnimationClip>();
    await Promise.all(r.value.clips.map(async (c) => { const clip = (await parse(new URL(c.file, DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
    const first = readdirSync(new URL('clips/', DIR)).sort()[0]!;
    return { man: r.value, clips, skeleton: async () => (await parse(new URL(`clips/${first}`, DIR))).scene };
  })();
  return kit;
}

/** In the air: a lifted clip, or a take-off (a one-shot from the ground into a lifted clip). Anything else is the ground. */
function airborne(meta: ReadonlyMap<string, ManifestClip>): (name: string) => boolean {
  const lifted = (n?: string) => !!n && !!meta.get(n)?.lift;
  return (n) => { const c = meta.get(n); return !!c && (lifted(n) || (!c.loop && lifted(c.to))); };
}

interface Run { takeOff: number | null; ground: string[]; swaps: number; again: { tourBefore: number; tourAfter: number; ground: string[] } }

async function journey(seed: number, picture: { widthPx: number; heightPx: number }): Promise<Run> {
  const { man, clips, skeleton } = await dragon();
  const meta = new Map(man.clips.map((c) => [c.name, c] as const)), air = airborne(meta);
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: () => undefined } as never);
  host.setEnergy('calm', 'everywhere');
  const e = new V2Engine(man, clips, await skeleton(), { random: seededRandom(seed) });
  host.attachEngine(e); host.setSize(0.75); host.layout(picture);
  // The face cam's no-go is on the floor in every scene: it cuts the strip short (to 0.42 m at
  // 960x540), and the centre the journey sends it to sits on its edge at 1280x720. Round 1 of this pin ran without it.
  if (!host.markedFloor()?.things.some((t) => t.zone)) throw new Error('the face cam zone is not on the floor');
  const step =(s: number, each?: (clip: string, t: number) => void) => { for (let f = 0, t = 0; f < s * FPS; f++) { host.update(1 / FPS); t += 1 / FPS; each?.(e.state.clip, t); } };
  step(2);
  host.setEnergy('lively', 'everywhere');
  const line = takeSkill('SKILL center').line!, res = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, line);
  if (!res.ok || res.act.kind !== 'move') throw new Error('SKILL center did not resolve to a move');
  host.move(command(res.act.request));
  step(12);
  host.setEnergy('lively', 'air'); // the mark: the journey's `SKILL range air`
  let takeOff: number | null = null, prev = e.state.clip, before = '', swaps = 0, since = 0;
  const ground = new Set<string>();
  const flight = man.locomotion.flight || null, pair = new Set(flight ? [flight.hover, flight.forward] : []);
  step(46, (clip, t) => {
    if (takeOff === null && air(clip)) takeOff = t;
    if (takeOff !== null && !air(clip)) ground.add(clip);
    if (clip !== prev) { if (clip === before && pair.has(clip) && pair.has(prev) && t - since < QUICK_SWAP_S) swaps++; since = t; before = prev; prev = clip; }
  });
  // The same range again (the Brain's `SKILL range air` while already at air): nothing restarts.
  const body = (e as unknown as { body: { tour: { i: number } } }).body;
  const tourBefore = body.tour.i;
  host.setEnergy('lively', 'air');
  const tourAfter = body.tour.i, again = new Set<string>();
  step(10, (clip) => { if (!air(clip)) again.add(clip); });
  return { takeOff, ground: [...ground], swaps, again: { tourBefore, tourAfter, ground: [...again] } };
}

describe('air only holds: the journey body-air-only-holds on the stone stage, 40 seeds at three picture sizes', () => {
  for (const picture of PICTURES) {
    it(`${picture.widthPx}x${picture.heightPx}: it takes off within 15 s, never comes down, does not flicker, and the same range again is a no-op`, { timeout: 120_000 }, async () => {
      const bad: string[] = [];
      for (const seed of SEEDS) {
        const r = await journey(seed, picture);
        if (r.takeOff === null || r.takeOff > 15) bad.push(`seed ${seed}: took off ${r.takeOff === null ? 'never' : `at +${r.takeOff.toFixed(1)} s`}`);
        if (r.ground.length) bad.push(`seed ${seed}: ground clips after the take-off: ${r.ground.join(', ')}`);
        if (r.swaps > 1) bad.push(`seed ${seed}: hover and forward flight bounced ${r.swaps} times within ${QUICK_SWAP_S} s, in 46 s`);
        if (r.again.tourAfter !== r.again.tourBefore) bad.push(`seed ${seed}: the same range again restarted the tour (${r.again.tourBefore} -> ${r.again.tourAfter})`);
        if (r.again.ground.length) bad.push(`seed ${seed}: ground clips after the same range again: ${r.again.ground.join(', ')}`);
      }
      expect(bad).toEqual([]);
    });
  }

  // A told place holds until told (the tour is off): under air only a body standing there lifts into the hover and
  // holds in the air. It stood on the floor for as long as the hold lasted.
  it('a told place that holds: the Air range lifts it into the hover, and it holds there', { timeout: 120_000 }, async () => {
    const { man, clips, skeleton } = await dragon();
    const meta = new Map(man.clips.map((c) => [c.name, c] as const)), air = airborne(meta), bad: string[] = [];
    for (const seed of [1, 2, 3, 4, 5]) {
      const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: () => undefined } as never);
      host.setEnergy('lively', 'everywhere');
      const e = new V2Engine(man, clips, await skeleton(), { random: seededRandom(seed) });
      host.attachEngine(e); host.setSize(0.75); host.layout(PICTURE);
      const res = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, takeSkill('SKILL go_side right').line!);
      if (!res.ok || res.act.kind !== 'move') throw new Error('SKILL go_side right did not resolve to a move');
      expect(host.move(command(res.act.request)).outcome).toBe('accepted');
      let held = false;
      for (let f = 0; f < 40 * FPS && !held; f++) { host.update(1 / FPS); held = host.moveState()?.hold === 'until told' && !e.going; }
      if (!held) { bad.push(`seed ${seed}: the told place never held`); continue; }
      for (let f = 0; f < 3 * FPS; f++) host.update(1 / FPS); // standing there, held
      host.setEnergy('lively', 'air');
      let takeOff: number | null = null;
      const ground = new Set<string>();
      for (let f = 0, t = 0; f < 30 * FPS; f++) {
        host.update(1 / FPS); t += 1 / FPS;
        const clip = e.state.clip;
        if (takeOff === null && air(clip)) takeOff = t;
        if (takeOff !== null && !air(clip)) ground.add(clip);
      }
      if (takeOff === null || takeOff > 15) bad.push(`seed ${seed}: held, it took off ${takeOff === null ? 'never' : `at +${takeOff.toFixed(1)} s`}`);
      if (ground.size) bad.push(`seed ${seed}: held, ground clips after the take-off: ${[...ground].join(', ')}`);
      if (host.moveState()?.hold !== 'until told') bad.push(`seed ${seed}: the hold was let go (${host.moveState()?.hold ?? 'none'})`);
    }
    expect(bad).toEqual([]);
  });
});
