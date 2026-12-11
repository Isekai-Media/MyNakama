// A new move takes over, on the two installed companions (the dragon and the fox), from a conversation log's walk:
// - "come closer" then "center": the center sat "queued; waits for the move under way" and never ran. A new move now
//   takes over at once, from where the body is.
// - "you're totally off the screen": the line said `at_the_edge, doing closer`. The body now knows its region of the
//   screen (left, center, right; top, bottom), out of view is its own word, and "center" brings it back into view.
// - "can you jump onto it": the brain had no row to the perch and jumped in place. `go_perch` sends it there: the dragon
//   flies up, a fox jumps up (its package's jump), and it sits on the top.
// Each line is the one a brain writes, resolved by the book against the registry this stage exports, and sent down the
// same `move` command the daemon sends.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { SKILL_BOOK, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { seededRandom } from '../../companion/machine.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { FACE_CAM, FPS, MARKED, PICTURE, command, watchAll } from './marksV2.testkit.ts';

const WORLD = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_facecam/scene.json', import.meta.url), 'utf8'));
const COMPANIONS = {
  dragon: 'winged-quadruped/dragon/',
  darkfox: 'ground-quadruped/fox/',
} as const;
type Who = keyof typeof COMPANIONS;
const dirOf = (who: Who) => new URL(`../../../../../../library/companions/${COMPANIONS[who]}`, import.meta.url);
const installed = (who: Who) => existsSync(new URL('companion.json', dirOf(who)));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };

/** An installed package, read as the app reads it: its manifest through the v2 reader, its real clip GLBs. */
async function load(who: Who) {
  const dir = dirOf(who), r = readManifest(JSON.parse(readFileSync(new URL('companion.json', dir), 'utf8')));
  if (!r.value) throw new Error(`${who}: the manifest is refused: ${r.reasons.join('; ')}`);
  const man = r.value, clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, dir))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const first = readdirSync(new URL('clips/', dir)).sort()[0]!;
  return { man, clips, skeleton: (await glb(new URL(`clips/${first}`, dir))).scene };
}
/** The OBS face-cam stage at 1440p; `marked`: the face cam marked a perch (and the alert box an obstacle). */
async function stage(who: Who, marked = false) {
  const { man, clips, skeleton } = await load(who);
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: () => undefined } as never);
  host.setEnergy('hyper', 'everywhere'); // the walk's energy: the life never stops moving
  const e = new V2Engine(man, clips, skeleton, { random: seededRandom(7) });
  host.attachEngine(e);
  host.setSize(0.75);
  host.layout(PICTURE);
  if (marked) host.setMarkedSources(MARKED);
  run(host, 2);
  return { host, e, skeleton };
}
const run = (host: StageHost, seconds: number) => { for (let f = 0; f < seconds * FPS; f++) host.update(1 / FPS); };
const until = (host: StageHost, done: () => boolean, seconds = 40) => { for (let f = 0; f < seconds * FPS && !done(); f++) host.update(1 / FPS); return done(); };
/** One skill line, as a brain's reply ends, sent as the daemon sends it: the lane's answer to each request. */
function say(host: StageHost, reply: string) {
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, takeSkill(reply).line!);
  if (!r.ok) throw new Error(`the book refused '${reply}': ${r.why}`);
  const steps = r.act.kind === 'move' ? [r.act.request] : r.act.kind === 'steps' ? r.act.steps : [];
  return steps.map((s) => host.move(command(s)));
}
const line = (host: StageHost) => host.moveState()!;

describe.each(Object.keys(COMPANIONS) as Who[])('moves take over, on %s', (who) => {
  it.skipIf(!installed(who))('red: "come closer" then "center" at Hyper: the center takes over at once, and it stands there', { timeout: 180_000 }, async () => {
    const { host, e } = await stage(who);
    expect(say(host, 'SKILL go_edge right')[0]!.outcome).toBe('accepted');
    // Re-pinned, card C2b: was run(host, 0.5), when the clip card's run had left the centre third. On the stride lock
    // it turns with C1's stepped turn and starts on its walk (`walkBeforeRun`), and at 0.5 s it was still in the centre
    // third, where "center" is rightly "already there". Now: on its way to the wall, out of the centre third.
    expect(until(host, () => e.going && line(host).zone !== 'centre', 5)).toBe(true);
    expect(say(host, 'SKILL come_closer')[0]).toMatchObject({ outcome: 'accepted', reason: 'comes closer' }); // it takes over the walk too
    expect(e.going).toBe(false); // the walk stopped where it was
    const center = say(host, 'SKILL center')[0]!;
    expect([center.outcome, center.reason]).toEqual(['accepted', 'runs to the centre']); // card B5: an ordered place runs. The log: "queued; waits for the move under way"
    expect(until(host, () => line(host).zone === 'centre' && line(host).hold === 'until told', 40)).toBe(true);
    // The depth step is done once its size is: Hyper's own steps never keep it "doing closer".
    expect(line(host).line).toMatch(/^centre, \S.*, holding until told, hyper, in view, bottom centre$/);
  });

  it.skipIf(!installed(who))('the region of the screen: in view by thirds; out of view is its own word; "center" brings it back into view', { timeout: 180_000 }, async () => {
    const { host, e } = await stage(who);
    say(host, 'SKILL go_edge left');
    expect(until(host, () => line(host).zone === 'left_edge' && line(host).hold !== null)).toBe(true);
    expect(line(host).screen).toBe('in view, bottom left');
    expect(host.engineState()!.stage!.region.words).toBe(line(host).screen); // one region, two readers
    // This world's face cam (its default box, bottom right) is a no-movement zone: told the right, it stops on the floor beside it.
    expect(say(host, 'SKILL go_side right')[0]!.reason).toMatch(/beside the facecam/);
    expect(until(host, () => !host.engine!.going && line(host).hold !== null)).toBe(true);
    expect(line(host).screen).toMatch(/^in view, bottom (centre|right)$/);
    // Out of the picture without leaving on purpose (the walk: it ran out past a side).
    const f = host.v2Frame!, z = (f.walk!.z[0] + f.walk!.z[1]) / 2;
    e.placeAt!(f.walk!.x[0] - f.visible.width, z, 0); // past the left edge: the right is behind the face cam (a no-movement zone)
    run(host, 1.2); // the line is sent at most once a second
    expect(line(host).zone).toBe('out_of_view');
    expect(line(host).screen).toBe('out of view, past the left edge');
    expect(host.engineState()!.stage).toMatchObject({ where: 'outside', away: null, region: { view: 'out_of_view' } });
    // Card B4: from out of view it comes back by its run, never a walk ("center ... promptly, by run or fly").
    expect(say(host, 'SKILL center')[0]).toMatchObject({ outcome: 'accepted', reason: 'runs to the centre' });
    expect(until(host, () => line(host).zone === 'centre' && line(host).hold === 'until told', 60)).toBe(true);
    expect(line(host).screen).toBe('in view, bottom centre');
  });

  it.skipIf(!installed(who))('"jump onto the perch": it travels to the face cam and lands on its top, never a jump in place', { timeout: 240_000 }, async () => {
    const { host, e, skeleton } = await stage(who, true);
    const marks = host.markedFloor()!, cam = marks.perches[0]!;
    expect(host.moveRegistry().scene.find((t) => t.name === cam.name)!.is).toMatch(who === 'dragon' ? /fly up to/ : /jump up on to/);
    const x0 = e.state.x;
    const [a] = say(host, 'SKILL go_perch'); // the one perch of the scene: its name may be left out
    expect(a).toMatchObject({ outcome: 'accepted', reason: `${who === 'dragon' ? 'flies' : 'jumps'} up to the top of the face cam and sits on it` });
    const way = watchAll(host, skeleton, () => !e.going && line(host).zone === cam.name && line(host).hold !== null, 60);
    const stand = marks.perchStand(cam, e.state.z)!;
    expect(line(host).zone).toBe(cam.name);
    expect(e.height).toBeCloseTo(stand.y, 3); // on its top
    expect(e.state.x).toBeGreaterThanOrEqual(stand.run[0] - 1e-3);
    expect(e.state.x).toBeLessThanOrEqual(stand.run[1] + 1e-3);
    expect(Math.abs(e.state.x - x0)).toBeGreaterThan(0.2); // it travelled there
    expect(way.worst.alert_box).toBe(0);
    expect(way.worst[cam.name]).toBe(0); // never through the face cam's picture
    expect(line(host).screen).toMatch(/^in view, (top|bottom) right$/); // FACE_CAM sits over the right third
    // And down again by a place on the floor, the way it came.
    expect(say(host, 'SKILL center')[0]!.outcome).toBe('accepted');
    const down = watchAll(host, skeleton, () => !e.going && line(host).zone === 'centre' && line(host).hold !== null, 60);
    expect(e.height).toBe(0);
    expect(down.worst[cam.name]).toBe(0);
    expect(down.worst.alert_box).toBe(0);
  });
});

describe('the face cam as the perch of the proof', () => {
  it('is the marks kit\'s face cam (right third, bottom of a 1080p canvas)', () => {
    expect(FACE_CAM.rect.x + FACE_CAM.rect.w / 2).toBeGreaterThan(1920 * 2 / 3);
  });
});
