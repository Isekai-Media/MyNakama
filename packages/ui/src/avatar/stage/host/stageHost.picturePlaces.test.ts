// Told top right, the top, beside the face cam or anywhere in between, the
// dragon goes there and says where, and the face cam is a no-go. The stone world (it carries the face cam box and its
// top, obs_stage_stone), the D3 dragon (a flier) and the fox (a ground body), driven by the requests the daemon
// sends (`{cmd:'move', place, at?}`) and the skill book's own rows. Arrival is judged by the screen's own words.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { SKILL_BOOK, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import { NAMED_PLACES, SPOT_NO_ROOM } from '@nakama/contracts/places';
import type { MoveRequest } from '@nakama/contracts/body';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readdirSync } from 'node:fs';
import { dragonPresent, inside } from './marksV2.testkit.ts';

const STONE = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_stone/scene.json', import.meta.url), 'utf8'));
const FPS = 60;
const PICTURE = { widthPx: 1920, heightPx: 1080 };
/** The stone world's default face-cam box on a 1920x1080 picture (its `screen.rectPx`). */
const CAM = { x0: 1408, x1: 1888, y0: 778, y1: 1048 };
const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };
async function dragon() {
  const man = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
  const clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const first = readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!;
  return { man, clips, skeleton: (await glb(new URL(`clips/${first}`, DRAGON_DIR))).scene };
}
const stage = async (body: 'dragon' | 'fox') => {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined } as never);
  host.setEnergy('calm', 'everywhere');
  const { man, clips, skeleton } = body === 'fox' ? { ...(await foxClips()), skeleton: await foxSkeleton() } : await dragon();
  const e = new V2Engine(man, clips, skeleton, { random: seededRandom(5) });
  host.attachEngine(e);
  host.layout(PICTURE);
  for (let f = 0; f < FPS; f++) host.update(1 / FPS);
  return { host, e, skeleton };
};
const place = (name: string, at?: { across: number; up: number }) => ({ cmd: 'move', place: name, ...(at ? { at } : {}) });
const fromBook = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}), ...(r.at ? { at: r.at } : {}) });
/** Runs until the move holds (arrived) or the time is up; the worst a bone was drawn inside the face cam below its top. */
function run(host: StageHost, skeleton: THREE.Object3D, seconds = 40) {
  const f = host.v2Frame!, e = host.engine!;
  let cam = 0, i = 0;
  for (; i < seconds * FPS; i++) {
    host.update(1 / FPS);
    cam = Math.max(cam, inside(f, skeleton, { ...CAM, y0: CAM.y0 + 12 }));
    if (!e.going && !e.flying && host.moveState()?.hold != null) break;
  }
  return { cam, done: i < seconds * FPS };
}

describe('the places of the picture on a v2 stage (stone world)', () => {
  it.skipIf(!dragonPresent)('the registry lists every place it can reach, spot included; the scene names the face cam from the world box', async () => {
    const { host } = await stage('dragon');
    const reg = host.moveRegistry(), names = reg.places.map((p) => p.name);
    for (const n of [...NAMED_PLACES, 'spot']) expect(names, n).toContain(n);
    expect(reg.places.find((p) => p.name === 'top_right')!.holds).toBe('hovers');
    expect(reg.places.find((p) => p.name === 'facecam_top')!.holds).toBe('lands');
    expect(reg.scene.map((t) => t.name)).toContain('facecam'); // no rect told, no marks: the world's own adjustable box
    for (const p of reg.places) expect((p.is ?? '').length, p.name).toBeLessThanOrEqual(200);
  });

  it.skipIf(!dragonPresent)('"fly to the top right": it flies there, holds in the air, and the screen says top right', { timeout: 120_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    const a = host.move(place('top_right'));
    expect([a.outcome, a.reason]).toEqual(['accepted', 'flies to the top right and holds there']);
    const r = run(host, skeleton);
    expect(r.done).toBe(true);
    expect(r.cam).toBe(0); // never drawn inside the face cam on the way
    expect(e.hovering).toBe(true);
    const s = host.moveState()!;
    expect([s.zone, s.screen]).toEqual(['top_right', 'in view, top right']);
    for (let i = 0; i < 3 * FPS; i++) host.update(1 / FPS);
    expect(e.hovering).toBe(true); // it holds there, it does not come down
  });

  it.skipIf(!dragonPresent)('top left, the top and the middle: each arrives where the screen says it is', { timeout: 180_000 }, async () => {
    const { host, skeleton } = await stage('dragon');
    for (const [name, words] of [['top_left', 'in view, top left'], ['top', 'in view, top centre'], ['middle', /^in view, (top|bottom) centre$/]] as const) {
      expect(host.move(place(name)).outcome, name).toBe('accepted');
      expect(run(host, skeleton).done, name).toBe(true);
      expect(host.moveState()!.zone, name).toBe(name);
      expect(host.moveState()!.screen, name).toMatch(typeof words === 'string' ? new RegExp(`^${words}$`) : words);
    }
  });

  it.skipIf(!dragonPresent)('go_perch facecam_top and go_facecam on send the same request, and it sits on top of the face cam', { timeout: 120_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    const registry = host.moveRegistry();
    const rows = ['go_perch facecam_top', 'go_facecam on'].map((line) => resolveSkill(SKILL_BOOK, { registry }, takeSkill(`SKILL ${line}`).line!));
    const reqs = rows.map((r) => (r.ok && r.act.kind === 'move' ? r.act.request : null));
    expect(reqs[0]).toEqual({ field: 'place', name: 'facecam_top' });
    expect(reqs[1]).toEqual(reqs[0]);
    expect(host.move(fromBook(reqs[0]!)).outcome).toBe('accepted');
    const r = run(host, skeleton);
    expect(r.done).toBe(true);
    expect(r.cam).toBe(0); // on top of it, never in it
    expect(host.moveState()!.zone).toBe('facecam_top');
    expect(e.height).toBeGreaterThan(0.3);
  });

  it.skipIf(!dragonPresent)('a spot: answered with where it went; one inside the face cam is bent out of it; a malformed at is refused', { timeout: 180_000 }, async () => {
    const { host, skeleton } = await stage('dragon');
    const a = host.move(place('spot', { across: 0.5, up: 0.75 }));
    expect(a.outcome).toBe('accepted');
    expect(a.reason).toMatch(/^went to in view, top centre( \(moved in to where it can be\))?$/); // its hover lift keeps its middle under about 2/3 of this picture
    expect(run(host, skeleton).done).toBe(true);
    expect([host.moveState()!.zone, host.moveState()!.screen]).toEqual(['spot', 'in view, top centre']);
    const b = host.move(place('spot', { across: 0.85, up: 0.15 })); // the middle of the face cam
    expect(b.outcome).toBe('accepted');
    expect(b.reason).toMatch(/^went to in view, \w+ \w+ \(moved out of a no-movement zone\)$/);
    expect(run(host, skeleton).cam).toBe(0);
    const c = host.move(place('spot', { across: 1, up: 1 })); // the very corner: kept in the picture
    expect(c.reason).toMatch(/\(moved in to where it can be\)$/);
    expect(host.move(place('spot', { across: 2, up: 0.5 })).reason).toBe('malformed');
    expect(host.move({ cmd: 'move', action: 'patrol', at: { across: 0.5, up: 0.5 } }).reason).toBe('malformed');
    expect(host.move(place('spot')).reason).toMatch(/^a spot takes at/);
    expect(SPOT_NO_ROOM).toBe('the picture cannot hold that spot');
  });

  it.skipIf(!dragonPresent)('the face cam is a no-go: sent to the right edge, it stops beside it and is never drawn inside it', { timeout: 120_000 }, async () => {
    const { host, e, skeleton } = await stage('dragon');
    const a = host.move(place('right_edge'));
    expect(a.outcome).toBe('accepted');
    expect(a.reason).toMatch(/facecam/);
    const r = run(host, skeleton);
    expect(r.cam).toBe(0);
    expect(e.height ?? 0).toBe(0);
    expect(host.move(place('beside_facecam')).reason).toMatch(/^(goes to the floor beside the face cam, on its left|already there)$/);
  });

  it('the fox (a ground body): no air place, a spot high up is clamped on to the floor', { timeout: 120_000 }, async () => {
    const { host, skeleton } = await stage('fox');
    const names = host.moveRegistry().places.map((p) => p.name);
    for (const n of ['top_left', 'top', 'top_right', 'middle', 'above_facecam']) expect(names, n).not.toContain(n);
    expect(host.move(place('top_right')).reason).toBe('this body does not fly');
    const a = host.move(place('spot', { across: 0.2, up: 0.9 }));
    expect([a.outcome, a.reason]).toEqual(['accepted', 'went to in view, bottom left (moved in to where it can be)']);
    expect(run(host, skeleton).cam).toBe(0);
  });
});
