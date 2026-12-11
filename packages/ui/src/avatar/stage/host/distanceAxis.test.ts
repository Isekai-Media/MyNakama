// The distance axis' engine half (default: the companion as it loads; close: it walks up to the camera, as if to
// whisper a secret; far: further away and smaller), on the two installed companions (the dragon
// and the fox), on the OBS face-cam stage with the face cam and the alert box marked.
// Each line is the one a brain writes, resolved by the book against the registry this stage exports, and sent down the
// same `move` command the daemon sends.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { BODY_STATE_KIND } from '@nakama/contracts/body';
import { DISTANCE_LEVELS, SKILL_BOOK, openRows, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { project } from '../space/frame.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { DEPTH, depthRadius } from '../../companion/v2/depth.ts';
import { seededRandom } from '../../companion/machine.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { FPS, MARKED, PICTURE, command, watchAll } from './marksV2.testkit.ts';

const WORLD = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_facecam/scene.json', import.meta.url), 'utf8'));
const COMPANIONS = {
  dragon: 'winged-quadruped/dragon/',
  darkfox: 'ground-quadruped/fox/',
} as const;
type Who = keyof typeof COMPANIONS;
const dirOf = (who: Who) => new URL(`../../../../../../library/companions/${COMPANIONS[who]}`, import.meta.url);
const installed = (who: Who) => existsSync(new URL('companion.json', dirOf(who)));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };

async function load(who: Who) {
  const dir = dirOf(who), r = readManifest(JSON.parse(readFileSync(new URL('companion.json', dir), 'utf8')));
  if (!r.value) throw new Error(`${who}: the manifest is refused: ${r.reasons.join('; ')}`);
  const man = r.value, clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, dir))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const first = readdirSync(new URL('clips/', dir)).sort()[0]!;
  return { man, clips, skeleton: (await glb(new URL(`clips/${first}`, dir))).scene };
}
/** The OBS face-cam stage at 1440p, the face cam a marked perch and the alert box an obstacle; the body states it logs. */
async function stage(who: Who) {
  const { man, clips, skeleton } = await load(who);
  const states: Array<Record<string, unknown>> = [];
  const log = (_l: string, _m: string, ctx?: Record<string, unknown>) => { if (ctx?.kind === BODY_STATE_KIND) states.push(ctx); };
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log } as never);
  host.setEnergy('hyper', 'everywhere'); // the walk's energy: the life never stops moving
  const e = new V2Engine(man, clips, skeleton, { random: seededRandom(7) });
  host.attachEngine(e);
  host.setSize(0.75);
  host.layout(PICTURE);
  host.setMarkedSources(MARKED);
  run(host, 2);
  return { host, e, skeleton, states };
}
const run = (host: StageHost, seconds: number) => { for (let f = 0; f < seconds * FPS; f++) host.update(1 / FPS); };
function say(host: StageHost, reply: string) {
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, takeSkill(reply).line!);
  if (!r.ok) throw new Error(`the book refused '${reply}': ${r.why}`);
  const steps = r.act.kind === 'move' ? [r.act.request] : r.act.kind === 'steps' ? r.act.steps : [];
  return steps.map((s) => host.move(command(s)));
}
const line = (host: StageHost) => host.moveState()!;
const scale = (e: V2Engine) => e.setDepth(Number.NaN);
const at = (host: StageHost, level: string) => () => line(host).distance === level && line(host).hold !== null;

describe.each(Object.keys(COMPANIONS) as Who[])('the distance axis, on %s', (who) => {
  it.skipIf(!installed(who))('the book offers the three levels, and the body starts at Default (the state line and EngineState name it)', { timeout: 180_000 }, async () => {
    const { host, states } = await stage(who);
    const row = openRows(SKILL_BOOK, { registry: host.moveRegistry() }).find((o) => o.row.name === 'distance')!;
    expect(row.open).toBe(true);
    expect(row.choices).toEqual([...DISTANCE_LEVELS]);
    expect(line(host).distance).toBe('default');
    expect(line(host).line).toMatch(/, default distance$/);
    expect(host.engineState()!.stage!.distance).toBe('default');
    expect(states.at(-1)!.distance).toBe('default'); // the daemon reads it off the body state it already gets
  });

  it.skipIf(!installed(who))('red: "close up": it walks toward the camera to the Close-up stop, big, in view and clear of the face cam and the box', { timeout: 240_000 }, async () => {
    const { host, e, skeleton, states } = await stage(who);
    const tall = () => { const f = host.v2Frame!, s = e.state, k = scale(e).now; return project(f, { x: s.x, y: 0, z: s.z }).y - project(f, { x: s.x, y: e.scale.height * k, z: s.z }).y; }; // drawn height, px
    const tall0 = tall();
    expect(say(host, 'Ooh, a secret? SKILL distance close_up')[0]).toMatchObject({ outcome: 'accepted', reason: 'walks right up to the camera' });
    const way = watchAll(host, skeleton, () => !e.going && at(host, 'close_up')(), 60);
    expect(line(host).distance).toBe('close_up');
    const k = scale(e).now;
    expect(k).toBeGreaterThan(1.3); // near and big: a whole step or more past the default
    expect(k).toBeLessThanOrEqual(DEPTH.near);
    expect(tall()).toBeGreaterThan(1.25 * tall0); // drawn nearer the lens: bigger on screen
    expect(line(host).screen).toMatch(/^in view, bottom centre$/); // in front of the camera's eye
    const fr = host.v2Frame!, foot = project(fr, { x: e.state.x, y: 0, z: e.state.z + k * depthRadius(e.scale) }).y;
    expect(foot).toBeLessThanOrEqual(fr.sizePx.heightPx + 0.5); // its nearest foot on the canvas: never cropped (to_me's near end is)
    expect(host.engineState()!.stage).toMatchObject({ distance: 'close_up', region: { view: 'in_view' } });
    expect(line(host).line).toMatch(/, close up$/);
    run(host, 1.2); // the body state is sent at most once a second
    expect(states.at(-1)!.distance).toBe('close_up'); // the field the daemon reads off the body state
    expect(way.worst.alert_box).toBe(0);
    expect(way.worst.face_cam).toBe(0);
    // It stays close up while its life plays on (Hyper): still clear of both, still in view.
    const stay = watchAll(host, skeleton, () => false, 4);
    expect([stay.worst.alert_box, stay.worst.face_cam]).toEqual([0, 0]);
    expect(line(host).distance).toBe('close_up');
    expect(line(host).screen).toMatch(/^in view, /);
  });

  it.skipIf(!installed(who))('red: "far", then back to "default": each stop by name on the line and in EngineState', { timeout: 180_000 }, async () => {
    const { host, e } = await stage(who);
    expect(say(host, 'SKILL distance far')[0]).toMatchObject({ outcome: 'accepted', reason: 'goes all the way back' });
    run(host, 0.1);
    expect(line(host).distance).toBeUndefined(); // on its way: between two stops
    let n = 0; while (!at(host, 'far')() && n++ < 20 * FPS) host.update(1 / FPS);
    expect(scale(e).now).toBeCloseTo(DEPTH.far, 2);
    expect(line(host).line).toMatch(/, far away$/);
    expect(host.engineState()!.stage!.distance).toBe('far');
    expect(say(host, 'SKILL distance default')[0]).toMatchObject({ outcome: 'accepted', reason: 'goes back to its default distance' });
    n = 0; while (!at(host, 'default')() && n++ < 20 * FPS) host.update(1 / FPS);
    expect(scale(e).now).toBeCloseTo(1, 2);
    expect(line(host).line).toMatch(/, default distance$/);
    expect(host.engineState()!.stage!.distance).toBe('default');
  });

  it.skipIf(!installed(who))('red: a level told mid-move takes over: close up cuts a walk to the wall, far cuts the close-up walk', { timeout: 240_000 }, async () => {
    const { host, e } = await stage(who);
    expect(say(host, 'SKILL go_edge right')[0]!.outcome).toBe('accepted');
    run(host, 0.5); // on its way to the wall
    expect(e.going).toBe(true);
    expect(say(host, 'SKILL distance close_up')[0]).toMatchObject({ outcome: 'accepted', reason: 'walks right up to the camera' });
    run(host, 0.3);
    expect(line(host).activity).toBe('doing close_up'); // the walk to the wall is gone
    expect(say(host, 'SKILL distance far')[0]).toMatchObject({ outcome: 'accepted', reason: 'goes all the way back' });
    expect(e.going).toBe(false); // the close-up walk stopped where it was
    let n = 0; while (!at(host, 'far')() && n++ < 20 * FPS) host.update(1 / FPS);
    expect(line(host).distance).toBe('far');
    expect(scale(e).now).toBeCloseTo(DEPTH.far, 2);
  });
});
