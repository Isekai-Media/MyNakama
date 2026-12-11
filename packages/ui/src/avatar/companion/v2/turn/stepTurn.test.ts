// The authoring pipeline's foot lock and stepped turn on the spot, carried into Nakama
// as data per companion. The legs and the turn are data; a companion without them keeps the old turn; the four turn
// rows of the authoring pipeline's turn proof are measured by the slide meter on the real 200 clip dragon; Idle turns to the viewer
// standing (and again past 10 degrees) and never sitting or lying; the stand lift is read from the life layer.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readManifest } from '../../package/manifestV2.ts';
import { seededRandom } from '../../machine.ts';
import { V2Engine } from '../engine.ts';
import { LIFE_FACE } from '../idle/idleLife.ts';
import { turnSet, turnTableFor } from './table.ts';

const DRAGON_DIR = new URL('../../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const MAN = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
const T = turnTableFor('dragon')!;
const D2R = Math.PI / 180, STEP = 1 / 60;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };

let clips: Map<string, THREE.AnimationClip>;
const MODEL = new URL(`clips/${readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!}`, DRAGON_DIR);
beforeAll(async () => {
  clips = new Map();
  await Promise.all(MAN.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
}, 300_000);
const engine = async (turnUse?: string, travelUse?: 'lock' | 'clips') => new V2Engine(MAN, clips, (await glb(MODEL)).scene, { random: seededRandom(7), ...(turnUse ? { turnUse } : {}), ...(travelUse ? { travelUse } : {}) });

describe('the legs and the turn are data per companion', () => {
  it("holds the authoring pipeline's four legs, its v6 set as the default and its slide limits, as ported", () => {
    expect(T.contacts).toEqual(['FrontToe_L', 'FrontToe_R', 'RearToe_L', 'RearToe_R']);
    expect(T.legs.map((l) => [l.upper, l.lower, l.end])).toEqual([['UpperArm_L', 'Forearm_L', 'FrontPaw_L'], ['UpperArm_R', 'Forearm_R', 'FrontPaw_R'], ['Thigh_L', 'Shin_L', 'Hock_L'], ['Thigh_R', 'Shin_R', 'Hock_R']]);
    expect(T.turn.use).toBe('v6');
    const v6 = turnSet(T)!;
    expect(v6.clips).toEqual({ left: 'turn_left_v4', right: 'turn_right_v4' });
    expect(v6.cast?.stepTurn).toMatchObject({ clipBelowDeg: 999, degPerSecond: 150, easeDeg: 20, gestureDeg: 90, tidySeconds: 0.45 });
    expect(v6.drop).toMatchObject({ maxMm: 20 });
    expect(T.slideLimit).toEqual({ mmPerSecond: 20, worstMmOnePlant: 20 });
    expect(T.look.refaceDeg).toBe(10);
    expect(turnSet(T, 'old')).toBeNull();
    expect(turnTableFor('fox')?.turn.use).toBe('lab'); // card no-foot-slide: the fox's legs and turn are data too
    expect(turnTableFor('no-such-companion')).toBeNull(); // a companion with no file keeps the old turn
  });
});

describe('the old turn stays where there is no data, or `old` is chosen', () => {
  it('the dragon set to old has no stepped turn and turns on the spot with its clips', async () => {
    const e = await engine('old');
    expect(e.turn).toBeNull();
    expect(e.body.spot).toBeNull();
    e.hold(true); e.body.alive.on = false;
    for (let i = 0; i < 20; i++) e.update(STEP);
    e.goTo({ x: -1.5, z: 0 }); // a quarter turn to the left
    const seen = new Set<string>();
    for (let i = 0; i < 180; i++) { e.update(STEP); seen.add(e.body.clipName); }
    expect([...seen].some((n) => n.startsWith('turn_'))).toBe(true);
  }, 120_000);
  it('the dragon on v6 has it, its four legs found', async () => {
    const e = await engine();
    expect(e.turn).not.toBeNull();
    expect(e.body.spot).toBe(e.turn);
    expect(e.turn!.hold.legs).toHaveLength(4);
  }, 120_000);
});

/** The authoring pipeline's turn proof (scene.js turnProof), one row: placed at `yawDeg`, 20 steps to settle, the meter reset, then the turn. */
async function row(name: string, yawDeg: number, goalYaw: number, intoWalk: boolean, about: 'origin' | 'feet' = 'origin') {
  // Card C2b: the rows into a walk measure C1's stepped turn ahead of the CLIP CARDS' walk, so they ask for the clips
  // (on the default lock, the authoring pipeline's carry walks on out of the turn: the origin went 1499 mm, the walk's own 1.5 m);
  // the same rows on the lock are gait/strideLock.test.ts's.
  const e = await engine(undefined, intoWalk ? 'clips' : undefined), b = e.body, T6 = e.turn!;
  T6.about = about;
  e.hold(true); b.alive.on = false;
  b.actor.yaw = yawDeg * D2R;
  for (let i = 0; i < 20; i++) e.update(STEP);
  T6.meter.reset();
  const settles0 = T6.hold.settles, yaw0 = b.actor.yaw;
  if (intoWalk) e.goTo({ x: b.actor.x + Math.sin(goalYaw) * 1.5, z: b.actor.z + Math.cos(goalYaw) * 1.5 }); // its turn is the stepped turn; the walk after it is the clip's (card C2)
  else expect(T6.face(() => goalYaw)).toBe(true);
  let t = 0, began = false, turned: number | null = null;
  for (; t < 20; ) {
    e.update(STEP); t += STEP;
    if (T6.busy) began = true;
    if (Math.abs(wrap(goalYaw - b.actor.yaw)) <= 5 * D2R) turned ??= t; else turned = null;
    if (began && !T6.busy) break;
  }
  let slide = 0, ft = 0, worst = 0;
  for (const g of Object.values(T6.meter.tags)) { slide += g.slide; ft += g.footTime; worst = Math.max(worst, g.worst); }
  return {
    turn: name, about, asked_deg: Math.round(Math.abs(wrap(goalYaw - yaw0)) / D2R), began, turned_s: turned === null ? null : +turned.toFixed(2), done_s: +t.toFixed(2),
    slide_mm_s: ft ? +((slide / ft) * 1000).toFixed(1) : 0, worst_mm_one_plant: +(worst * 1000).toFixed(1), lock_steps: T6.hold.settles - settles0,
    ended_deg: Math.round(b.actor.yaw / D2R), origin_moved_mm: Math.round(Math.hypot(b.actor.x, b.actor.z) * 1000), drop_most_mm: +(T6.drop.most * 1000).toFixed(1), clip_after: b.clipName,
  };
}

describe('the slide, measured on the four turn rows of the authoring pipeline (criterion 6)', () => {
  const AUTHORING = { 'quarter on the spot': 7.4, 'half on the spot': 5.9, 'quarter into a walk': 7.8, 'half into a walk': 13.1 } as const;
  it('each turn steps round with one plant sliding at most 20 mm, and its mm a second is printed beside the authoring pipeline', async () => {
    const rows = [
      await row('quarter on the spot', 90, 0, false),
      await row('half on the spot', 180, 0, false),
      await row('quarter into a walk', 0, Math.PI / 2, true),
      await row('half into a walk', -90, Math.PI / 2, true),
    ];
    console.log('C1-SLIDE ' + JSON.stringify(rows.map((r) => ({ ...r, authoring_slide_mm_s: AUTHORING[r.turn as keyof typeof AUTHORING] }))));
    // the authoring pipeline's own pivot, the middle of the feet, for the Report (Nakama turns about its origin: the stage plans from it)
    const feet = [await row('quarter on the spot', 90, 0, false, 'feet'), await row('half on the spot', 180, 0, false, 'feet')];
    console.log('C1-SLIDE-FEET ' + JSON.stringify(feet));
    for (const r of rows) {
      expect(r.origin_moved_mm, r.turn).toBe(0); // the place the stage planned from stays where it was
      expect(r.began, r.turn).toBe(true);
      expect(r.turned_s, r.turn).not.toBeNull();
      expect(r.worst_mm_one_plant, r.turn).toBeLessThanOrEqual(T.slideLimit.worstMmOnePlant);
      expect(r.slide_mm_s, r.turn).toBeLessThanOrEqual(T.slideLimit.mmPerSecond);
      expect(r.lock_steps, r.turn).toBeGreaterThan(0); // its feet stepped round under it
    }
  }, 300_000);
});

describe('the turn to camera on Idle (criterion 5)', () => {
  it('standing, it steps round to the viewer from the middle of its feet, and again once the viewer is more than 10 degrees off', async () => {
    const e = await engine(), b = e.body, IL = e.idleLife!;
    const side = { x: 4, y: 1, z: 4 }; // 45 degrees to its left
    e.setViewer(side);
    e.setEnergy('idle', 'ground');
    for (let i = 0; i < 60 * 30 && IL.faces.start === 0; i++) e.update(STEP);
    expect(IL.faces.start).toBeGreaterThan(0);
    for (let i = 0; i < 60 * 4 && e.turn!.busy; i++) e.update(STEP);
    const m = e.turn!.feetMiddle(), want = Math.atan2(side.x - m.x, side.z - m.z);
    expect(Math.abs(wrap(want - b.actor.yaw)) / D2R).toBeLessThanOrEqual(T.ground.faceWithinDeg + 1);
    // the viewer moves 30 degrees: it steps round again, standing, once it is back on a quiet stand
    const again0 = IL.faces.again, moved = { x: 5.6, y: 1, z: 0.5 };
    e.setViewer(moved);
    let at = -1;
    for (let i = 0; i < 60 * 120; i++) { e.update(STEP); if (IL.faces.again > again0 || (IL.faces.start > 1 && at < 0)) { at = i; break; } }
    expect(at).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 60 * 4 && e.turn!.busy; i++) e.update(STEP);
    const m2 = e.turn!.feetMiddle();
    expect(Math.abs(wrap(Math.atan2(moved.x - m2.x, moved.z - m2.z) - b.actor.yaw)) / D2R).toBeLessThanOrEqual(T.look.refaceDeg);
  }, 300_000);

  it('sitting or lying it never gets up to turn: only a quiet stand is given the face step', async () => {
    const e = await engine(), IL = e.idleLife!;
    e.setViewer({ x: 4, y: 1, z: 4 }); e.setEnergy('idle', 'ground');
    const seen: Record<string, number> = {};
    for (const posture of ['sit', 'lie', 'stand'] as const) {
      for (let i = 0; i < 400; i++) {
        IL.director.posture = posture;
        const steps = IL.day(), it = IL.intent!;
        if (it.do !== 'quiet') continue;
        seen[it.posture] = (seen[it.posture] ?? 0) + 1;
        expect(steps.some((s) => s[0] === LIFE_FACE), `${it.posture}`).toBe(it.posture === 'stand');
      }
    }
    expect(Object.keys(seen).sort()).toEqual(['lie', 'sit', 'stand']);
  }, 120_000);
});

describe('the stand lift (criterion 4)', () => {
  it("standing still under Idle's lean, the foot lock asks LifeLayer.liftToleranceMm and holds its paws within 12 mm", async () => {
    const e = await engine(), IL = e.idleLife!, spy = vi.spyOn(IL.layer, 'liftToleranceMm');
    e.setViewer({ x: 0, y: 1, z: 6 }); e.setEnergy('idle', 'ground');
    let holding = false;
    for (let i = 0; i < 60 * 20 && !holding; i++) { e.update(STEP); holding = IL.layer.L.holding && !e.turn!.busy; }
    expect(holding).toBe(true);
    e.update(STEP);
    expect(spy).toHaveBeenCalledWith(T.cast.contact.meterMm, false);
    expect(e.turn!.hold.lift).toBeCloseTo(0.012, 6);
    expect(e.turn!.hold.on).toBe(true);
  }, 120_000);
});

/** A seeded stretch of Idle with the viewer off to one side and moved now and then: the life's counts, old turn against v6. */
async function idleRun(turnUse: string, minutes: number) {
  const e = await engine(turnUse), IL = e.idleLife!, D = IL.director;
  const views = [{ x: 4, y: 1, z: 4 }, { x: -3, y: 1, z: 5 }, { x: 0, y: 1, z: 6 }, { x: 5, y: 1, z: 1 }];
  e.setViewer(views[0]!); e.setEnergy('idle', 'ground');
  const frames = minutes * 60 * 30;
  for (let f = 0; f < frames; f++) {
    if (f % (90 * 30) === 0) e.setViewer(views[(f / (90 * 30)) % views.length]!); // the camera moves every minute and a half
    e.update(1 / 30);
  }
  return { turn: turnUse, minutes, fidgets: D.n.fidget, gags: D.n.gag, postures: D.n.posture, faces: { ...IL.faces }, forced: IL.forced, givenUp: IL.givenUp, turns: e.turn?.turns ?? 0 };
}

describe("card B's fidget rate with the turn to camera (criterion 5: a count, no tuning)", () => {
  it('a seeded twelve minutes, old turn and v6, the camera moved every minute and a half', async () => {
    const old = await idleRun('old', 12), v6 = await idleRun('v6', 12);
    console.log('C1-IDLE-COUNTS ' + JSON.stringify({ old, v6 }));
    expect(v6.faces.start).toBeGreaterThan(0);
    expect(v6.forced + v6.givenUp).toBe(0);
    expect(old.faces.start + old.faces.again).toBe(0);
  }, 600_000);
});
