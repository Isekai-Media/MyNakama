// A v2 companion goes where the skill book sends it. The script below is the same line a
// brain writes (`SKILL go_edge left`), resolved by the one resolver against the registry this stage exports, and sent
// down the same `move` command the daemon sends. Where the body ends up is read off the engine and the state line.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { SKILL_BOOK, openRows, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import type { MoveRequest } from '@nakama/contracts/body';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { roamX } from '../../companion/behaviour.ts';
import { LEFT_WALL, RIGHT_WALL, WALL_REACH_SHARE } from '../v2/v2Places.ts';
import { DEPTH, depthRadius } from '../../companion/v2/depth.ts';
/** An edge place stops past the walk's end by the length its drawn body does not reach (v2Places WALL_REACH_SHARE). */
const wallOf = (e: V2Engine) => (1 - WALL_REACH_SHARE) * depthRadius(e.scale);
import { readManifest } from '../../companion/package/manifestV2.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const WORLD = plainObsStage();
const FPS = 60;
/** The D3 dragon's package, read as the fox's is (testkit.ts): its manifest through the v2 reader, its real clip GLBs. */
const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
/** The dragon, installed under this id again since swap part 2 (1.3.0); its two real-package tests run only while it is installed. */
const dragonPresent = existsSync(new URL('companion.json', DRAGON_DIR));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };
async function dragon() {
  const r = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8')));
  if (!r.value) throw new Error(`the dragon's manifest is refused: ${r.reasons.join('; ')}`);
  const man = r.value, clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const first = readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!;
  return { man, clips, skeleton: (await glb(new URL(`clips/${first}`, DRAGON_DIR))).scene };
}
const stage = async (body: 'fox' | 'dragon' = 'fox') => {
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: () => undefined } as never);
  host.setEnergy('lively', 'everywhere');
  const { man, clips, skeleton } = body === 'fox' ? { ...(await foxClips()), skeleton: await foxSkeleton() } : await dragon();
  const e = new V2Engine(man, clips, skeleton, { random: seededRandom(3) });
  host.attachEngine(e);
  host.layout({ widthPx: 1920, heightPx: 1080 });
  for (let f = 0; f < 2 * FPS; f++) host.update(1 / FPS);
  return { host, e };
};
const run = (host: StageHost, seconds: number) => { for (let f = 0; f < seconds * FPS; f++) host.update(1 / FPS); };
const until = (host: StageHost, done: () => boolean, seconds = 40) => { for (let f = 0; f < seconds * FPS && !done(); f++) host.update(1 / FPS); return done(); };
/** A walk ends within a stride of its goal (metres). */
const ARRIVE_M = 0.15;
const command = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}) });

/** One line of the script, as a brain's reply ends: resolved by the book, sent as the daemon sends it, run to its end. */
function say(host: StageHost, e: V2Engine, reply: string) {
  const line = takeSkill(reply).line!;
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, line);
  if (!r.ok) return { resolved: r, answers: [] };
  const steps = r.act.kind === 'move' ? [r.act.request] : r.act.kind === 'steps' ? r.act.steps : [];
  const answers = steps.map((s) => {
    const a = host.move(command(s));
    until(host, () => !e.going && host.moveState()?.hold !== null);
    return a;
  });
  return { resolved: r, answers };
}

describe('the skill book moves a v2 companion to named places, and it knows its walls', () => {
  it('the registry lists the five places across, the depth steps and the two walls', async () => {
    const { host } = await stage();
    const reg = host.moveRegistry();
    // The places of the picture: a ground body on a stage with no face cam adds the spot only.
    expect(reg.places.map((p) => p.name)).toEqual(['left_edge', 'left', 'centre', 'right', 'right_edge', 'step_left', 'step_right', 'spot']);
    expect(reg.actions.map((a) => a.name)).toEqual(expect.arrayContaining(['hide', 'sit', 'run']));
    expect(reg.scene.map((t) => `${t.name}:${t.kind}`)).toEqual(['floor:floor', `${LEFT_WALL}:wall`, `${RIGHT_WALL}:wall`]);
    expect(reg.scene[1]!.is).toBe('the left border of the stream picture (the overlay in OBS): left_edge is right against it');
  });

  it("the OBS walls: when the scene shows only a part of the picture, the walls and both edges are that part's", { timeout: 120_000 }, async () => {
    const { host, e } = await stage();
    const full = host.v2Frame!.walk!, vis = host.v2Frame!.visible.width;
    expect(host.move({ v: 1, cmd: 'move', shown: [0.2, 0.8] })).toMatchObject({ outcome: 'accepted', name: 'shown' });
    const walk = host.v2Frame!.walk!;
    expect(walk.x[0]).toBeCloseTo(full.x[0] + 0.2 * vis, 5); // each wall came in by a fifth of the picture
    expect(walk.x[1]).toBeCloseTo(full.x[1] - 0.2 * vis, 5);
    expect(walk.x[1] - walk.x[0]).toBeGreaterThan(0.5);
    for (const [reply, end, zone] of [['SKILL go_edge left', 0, 'left_edge'], ['SKILL go_edge right', 1, 'right_edge']] as const) {
      expect(say(host, e, reply).answers.map((a) => a.outcome), reply).toEqual(['accepted']);
      expect(Math.abs(e.state.x - (roamX(walk, e.state.z)[end] + (end ? 1 : -1) * wallOf(e)))).toBeLessThan(ARRIVE_M);
      expect(host.moveState()?.zone).toBe(zone);
      run(host, 8);
    }
    expect(e.state.x).toBeLessThan(roamX(full, e.state.z)[1] - 0.15 * vis); // well short of the picture's own right wall
    // The whole picture again: the picture's own walls. A part out of shape is not one, and is refused as a move.
    host.move({ v: 1, cmd: 'move', shown: null });
    expect(host.v2Frame!.walk!.x).toEqual(full.x);
    expect(host.move({ v: 1, cmd: 'move', shown: [0.9, 0.2] }).outcome).toBe('refused');
    expect(host.v2Frame!.walk!.x).toEqual(full.x);
  });

  it('the streamer\'s camera is in the scene list with where it sits, once the setup told the stage its rectangle', async () => {
    const { host } = await stage();
    host.setFacecamRect({ x: 1500, y: 780, w: 400, h: 280 }, { w: 1920, h: 1080 });
    const scene = host.moveRegistry().scene;
    expect(scene.find((t) => t.name === 'facecam')).toEqual({ name: 'facecam', kind: 'object', lands: false, is: "the streamer's camera picture, over the right third of the picture, at the bottom" });
    expect(scene.at(-1)).toEqual({ name: 'facecam_top', kind: 'perch', lands: true, is: "sitting on top of the streamer's face cam" }); // its top, the go_perch row's name
  });

  it('a scripted transcript: left edge, right edge, the middle, the right side; each ends where it was told and holds until told', { timeout: 120_000 }, async () => {
    const { host, e } = await stage();
    const walk = host.v2Frame!.walk!;
    const at = () => roamX(walk, e.state.z);
    const script: Array<[string, (x: number, x0: number, x1: number) => void, string]> = [
      ['On my way. SKILL go_edge left', (x, x0) => expect(Math.abs(x - (x0 - wallOf(e)))).toBeLessThan(ARRIVE_M), 'left_edge'],
      ['SKILL go_edge right', (x, _x0, x1) => expect(Math.abs(x - (x1 + wallOf(e)))).toBeLessThan(ARRIVE_M), 'right_edge'],
      ['Back to the middle.\nSKILL center', (x, x0, x1) => expect(Math.abs(x - (x0 + x1) / 2)).toBeLessThan(ARRIVE_M), 'centre'],
      ['SKILL go_side right.', (x, x0, x1) => expect(Math.abs(x - (x0 + ((x1 - x0) * 5) / 6))).toBeLessThan(ARRIVE_M), 'right'],
    ];
    for (const [reply, check, zone] of script) {
      const { resolved, answers } = say(host, e, reply);
      expect(resolved.ok, reply).toBe(true);
      expect(answers.map((a) => a.outcome), reply).toEqual(['accepted']);
      const [x0, x1] = at();
      check(e.state.x, x0, x1);
      expect(host.moveState()?.zone).toBe(zone);
      expect(host.moveState()?.hold).toBe('until told');
      run(host, 3); // it stays: a told place is not wandered off from
      expect(host.moveState()?.zone).toBe(zone);
      run(host, 5); // past the rate window's share, so the script's next line is never over the cap
    }
    // Asked for the place it holds: met, nothing replayed.
    expect(host.move({ cmd: 'move', place: 'right' })).toMatchObject({ outcome: 'accepted', reason: 'already holds until told' });
  });

  it('depth on the OBS stage is the engine\'s scale: closer, further, nose to the lens, way back and the default, by the book\'s rows', { timeout: 120_000 }, async () => {
    const { host, e } = await stage();
    const depth = () => e.setDepth(Number.NaN); // the contract's read: it asks nothing
    const script: Array<[string, (now: number) => void, RegExp | null]> = [
      ['Coming! SKILL come_closer', (k) => expect(k).toBeCloseTo(DEPTH.near ** (1 / DEPTH.steps), 2), /\(1 step closer than its default distance\)/],
      ['SKILL to_me', (k) => expect(k).toBeGreaterThan(1.3), /closer than its default distance/],
      ['SKILL default_distance', (k) => expect(k).toBeCloseTo(1, 2), null],
      ['SKILL fly_away', (k) => expect(k).toBeCloseTo(DEPTH.far ** (1 / DEPTH.steps), 2), /\(1 step further than its default distance\)/],
      ['SKILL way_back', (k) => expect(k).toBeCloseTo(DEPTH.far, 2), /\(4 steps further than its default distance\)/],
    ];
    for (const [reply, check, state] of script) {
      const { resolved, answers } = say(host, e, reply);
      expect(resolved.ok, reply).toBe(true);
      expect(answers.map((a) => a.outcome), reply).toEqual(['accepted']);
      const d = depth();
      expect(Math.abs(d.now - d.target), reply).toBeLessThan(1e-3); // it had arrived before the lane said it holds
      check(d.now);
      run(host, 2);
      if (state) expect(host.moveState()!.line).toMatch(state); else { expect(host.moveState()!.line).not.toMatch(/than its default distance/); expect(host.moveState()!.line).toMatch(/, default distance$/); } // the distance axis names the stop
      run(host, 7); // past the rate window's share
    }
    // At an end the engine's own answer is said as it is, and nothing moves.
    expect(host.move({ cmd: 'move', action: 'farthest' })).toMatchObject({ outcome: 'refused', reason: 'already as far as it goes' });
    expect(host.move({ cmd: 'move', action: 'further' })).toMatchObject({ outcome: 'refused', reason: 'already as far as it goes' });
  });

  it('nose to the lens stops where the walls leave room, and the edges are still its walls at that size', { timeout: 120_000 }, async () => {
    const { host, e } = await stage();
    expect(say(host, e, 'SKILL to_me').answers.map((a) => a.outcome)).toEqual(['accepted']);
    const near = e.setDepth(Number.NaN).target;
    expect(near).toBeGreaterThan(1.3);
    expect(host.move({ cmd: 'move', action: 'closer' })).toMatchObject({ outcome: 'refused', reason: near < DEPTH.near - 1e-6 ? 'already as near as this stage has room for' : 'already as near as it goes' });
    run(host, 8);
    const { answers } = say(host, e, 'SKILL go_edge left');
    expect(answers.map((a) => a.outcome)).toEqual(['accepted']);
    expect(host.moveState()?.zone).toBe('left_edge');
    expect(e.state.x).toBeGreaterThan(roamX(host.v2Frame!.walk!, e.state.z)[0] - 1e-6); // a bigger body stands further in, never past the wall
  });

  it('the paths: a patrol touches both walls and comes home; a swoop comes to the lens and goes back; a circle goes round and home', { timeout: 240_000 }, async () => {
    const { host, e } = await stage();
    const walk = host.v2Frame!.walk!;
    const trace = (reply: string) => {
      const line = takeSkill(reply).line!, r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, line);
      expect(r, reply).toMatchObject({ ok: true, act: { kind: 'move' } });
      const a = host.move(command((r as { act: { request: MoveRequest } }).act.request));
      let minX = e.state.x, maxX = e.state.x, minK = 1, maxK = 1;
      const done = until(host, () => {
        const k = e.setDepth(Number.NaN).now;
        minX = Math.min(minX, e.state.x); maxX = Math.max(maxX, e.state.x); minK = Math.min(minK, k); maxK = Math.max(maxK, k);
        return host.moveState()?.hold !== null && !e.going;
      }, 90);
      return { a, done, minX, maxX, minK, maxK };
    };
    say(host, e, 'SKILL center');
    run(host, 8);
    const home = e.state.x, [x0, x1] = roamX(walk, e.state.z);
    const patrol = trace('Patrolling. SKILL patrol');
    expect(patrol.a).toMatchObject({ outcome: 'accepted', reason: 'starts its patrol' });
    expect(patrol.done).toBe(true);
    expect(patrol.minX - x0).toBeLessThan(ARRIVE_M);
    expect(x1 - patrol.maxX).toBeLessThan(ARRIVE_M);
    expect(Math.abs(e.state.x - home)).toBeLessThan(ARRIVE_M);
    expect(host.moveState()?.hold).toBe('a while'); // one move, one hold at its end
    run(host, 30);
    const swoop = trace('SKILL swoop');
    expect(swoop.a.outcome).toBe('accepted');
    expect(swoop.done).toBe(true);
    expect(swoop.maxK).toBeGreaterThan(1.3);
    expect(e.setDepth(Number.NaN).target).toBeCloseTo(1, 3);
    run(host, 30);
    const before = e.state.x;
    const circle = trace('SKILL circle');
    expect(circle.a.outcome).toBe('accepted');
    expect(circle.done).toBe(true);
    expect(circle.minK).toBeLessThan(0.7); // it went back for the far side
    expect(circle.maxX - circle.minX).toBeGreaterThan((x1 - x0) * 0.9); // and from wall to wall
    expect(Math.abs(e.state.x - before)).toBeLessThan(ARRIVE_M);
    expect(e.setDepth(Number.NaN).target).toBeCloseTo(1, 3);
  });

  it('a path is one move to the lane: a place asked meanwhile takes over at once, and is gone to and held', { timeout: 120_000 }, async () => {
    const { host } = await stage();
    expect(host.move({ cmd: 'move', action: 'patrol' }).outcome).toBe('accepted');
    run(host, 1);
    expect(host.move({ cmd: 'move', place: 'right_edge' })).toMatchObject({ outcome: 'accepted', reason: 'runs to the right edge' });
    expect(until(host, () => host.moveState()?.zone === 'right_edge' && host.moveState()?.hold === 'until told', 90)).toBe(true);
    run(host, 6);
    expect(host.moveState()?.zone).toBe('right_edge'); // no leg of the patrol pulls it away afterwards
  });

  it.skipIf(!dragonPresent)('each body gets its own chapter: the dragon its air rows, the fox none, and the stage\'s names are never cut', { timeout: 120_000 }, async () => {
    const rows = (reg: ReturnType<StageHost['moveRegistry']>) => openRows(SKILL_BOOK, { registry: reg }).filter((o) => o.open && o.row.chapter === 'movement').map((o) => o.row.name);
    const AIR = ['take_off', 'fly', 'glide', 'land', 'loop', 'dive'];
    const fox = (await stage()).host.moveRegistry(), d3 = (await stage('dragon')).host.moveRegistry();
    for (const reg of [fox, d3]) {
      expect(reg.actions.slice(0, 9).map((a) => a.name)).toEqual(['hide', 'closer', 'further', 'nearest', 'farthest', 'default_depth', 'patrol', 'swoop', 'circle']);
      expect(reg.actions.length).toBeLessThanOrEqual(44); // the daemon's bound (BODY_LIST_MAX)
    }
    // The clips are the package's own list for the brain, in its own words: no transition, no alert reaction, no prop clip.
    // The whole lists, as the daemon's transcript test holds them (daemon `avatar/movementChapter.test.ts`, FOX_ACTIONS and D3_ACTIONS).
    const STAGE = ['hide', 'closer', 'further', 'nearest', 'farthest', 'default_depth', 'patrol', 'swoop', 'circle', 'showcase', 'close_up'];
    // The fox's list is its package's own `brain.clips` too (1.1.0 offers 30; the hand list of 1.0.0's 22 is gone).
    const foxOffered = readManifest(JSON.parse(readFileSync(new URL('../../../../../../library/companions/ground-quadruped/fox/companion.json', import.meta.url), 'utf8'))).value!.brain!.clips.map((b) => b.clip);
    expect(foxOffered).toEqual(expect.arrayContaining(['dance', 'backflip', 'roll', 'stand', 'sit', 'walk', 'run', 'sprint']));
    expect(fox.actions.map((a) => a.name)).toEqual([...STAGE, ...foxOffered]);
    // The dragon's list is its package's own `brain.clips`, read from the shipped manifest (1.3.0 offers 27; a repack moves it).
    const offered = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!.brain!.clips.map((b) => b.clip);
    expect(d3.actions.map((a) => a.name)).toEqual([...STAGE, ...offered]);
    expect(offered).toEqual(expect.arrayContaining(['stand', 'walk', 'hover', 'fly_forward', 'glide', 'fly_flip', 'fly_roll_left']));
    expect(d3.actions.map((a) => a.name).filter((n) => /^(air_)?event_/.test(n))).toEqual([]);
    expect(fox.actions.find((a) => a.name === 'roll')!.does).toBe('a barrel roll in the air');
    expect(fox.actions.map((a) => a.name)).not.toEqual(expect.arrayContaining(['event_follow']));
    expect(fox.body).toEqual({ walk: true, fly: false, hover: false, land: false });
    expect(d3.body).toEqual({ walk: true, fly: true, hover: true, land: true });
    // Every body opens `distance` (b6e17c0's movement row, after `default_distance`): its three levels are stage names every body has.
    expect(rows(fox)).toEqual(['go_edge', 'go_side', 'step_side', 'center', 'go_spot', 'come_closer', 'fly_away', 'to_me', 'way_back', 'default_distance', 'distance', 'patrol', 'swoop', 'circle', 'roll', 'flip', 'hide']);
    expect(rows(d3)).toEqual(['go_edge', 'go_side', 'step_side', 'center', 'go_up', 'go_corner', 'go_middle', 'go_spot', 'come_closer', 'fly_away', 'to_me', 'way_back', 'default_distance', 'distance', 'patrol', 'swoop', 'circle', ...AIR, 'roll', 'flip', 'hide']);
    // The same row is each body's own clip.
    expect(resolveSkill(SKILL_BOOK, { registry: fox }, { row: 'roll', arg: '' })).toMatchObject({ ok: true, act: { request: { field: 'action', name: 'roll' } } });
    expect(resolveSkill(SKILL_BOOK, { registry: d3 }, { row: 'roll', arg: '' })).toMatchObject({ ok: true, act: { request: { field: 'action', name: 'fly_roll_left' } } });
    expect(resolveSkill(SKILL_BOOK, { registry: fox }, { row: 'take_off', arg: '' })).toEqual({ ok: false, row: 'take_off', why: 'this body does not fly' });
  });

  it.skipIf(!dragonPresent)('the dragon\'s air rows play on its real package: up to a hover, a loop, a roll, a flight, and down again', { timeout: 240_000 }, async () => {
    const { host, e } = await stage('dragon');
    const script: Array<[string, string, (place: string) => void]> = [
      ['Up I go! SKILL take_off', 'hover', (place) => expect(place).toBe('hover')],
      // A loop and a roll are judged where they play, in the air (both on 1.3.0's fly_forward road); where the body ends
      // after them depends on the hold's release timing and the frame's walk-home rule (the swap part 2 finding).
      ['SKILL loop', 'fly_flip', () => undefined],
      ['SKILL roll', 'fly_roll_left', () => undefined],
      ['SKILL land', 'stand', (place) => expect(place).toBe('stand')],
    ];
    for (const [reply, clip, check] of script) {
      const line = takeSkill(reply).line!, r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, line);
      expect(r, reply).toMatchObject({ ok: true, act: { kind: 'move', request: { field: 'action', name: clip } } });
      expect(host.move(command((r as { act: { request: MoveRequest } }).act.request)).outcome, reply).toBe('accepted');
      let played = false, aloft = true;
      until(host, () => { if (e.state.clip === clip) { played = true; aloft &&= e.state.place !== 'stand' && e.state.place !== 'walk'; } return played && !e.going && host.moveState()?.hold !== null && e.state.queue.length === 0 && e.state.clip === e.state.place; }, 40);
      expect(played, reply).toBe(true);
      if (clip.startsWith('fly_')) expect(aloft, `${reply}: it plays in the air`).toBe(true);
      check(e.state.place);
      run(host, 9);
    }
  });

  it('improvise plays its steps in order through the same door', { timeout: 120_000 }, async () => {
    const { host, e } = await stage();
    const walk = host.v2Frame!.walk!;
    const { resolved, answers } = say(host, e, 'I will improvise that. SKILL improvise go_edge left, center');
    expect(resolved).toMatchObject({ ok: true, act: { kind: 'steps', steps: [{ field: 'place', name: 'left_edge' }, { field: 'place', name: 'centre' }] } });
    expect(answers.map((a) => a.outcome)).toEqual(['accepted', 'accepted']);
    const [x0, x1] = roamX(walk, e.state.z);
    expect(Math.abs(e.state.x - (x0 + x1) / 2)).toBeLessThan(ARRIVE_M);
  });

  it('while it hides, no place is offered: the rows close with the body', async () => {
    const { host } = await stage();
    expect(host.move({ cmd: 'move', action: 'hide' }).outcome).toBe('accepted');
    until(host, () => host.v2Presence?.away === 'out');
    run(host, 2);
    expect(host.moveRegistry().places).toEqual([]);
    expect(resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, { row: 'go_edge', arg: 'left' })).toEqual({ ok: false, row: 'go_edge', why: 'this body cannot do it here' });
    expect(resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, { row: 'come_back', arg: '' })).toMatchObject({ ok: true });
  });
});
