// Card no-foot-slide: the fox walks, starts, stops and turns on the World Lab's method (the stride lock and the foot
// lock, carried by its gait and turn tables), and its planted feet slide no more than a named ceiling. The course is the
// World Lab's own (cast.json `course.legs`, scale 1); the measure is turn/slide.ts, the lab's slide.js, with each
// contact's stand height read off the stand clip as StepTurn reads it, so the meter is the same before and after.
import { expect, it } from 'vitest';
import * as THREE from 'three';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { SlideMeter } from './turn/slide.ts';
import { FOX_FEET as FEET, foxClips, foxModel, standOf } from './testkit.ts';

const STEP = 1 / 60;
/** The World Lab's course: [metres ahead, metres to the left, gait], each from where the fox stands and faces. */
const LEGS: [number, number, 'walk' | 'run'][] = [[3, 0, 'walk'], [0, 2.2, 'walk'], [2.2, 1, 'walk'], [-2.5, -1.2, 'walk'], [6, 0.6, 'run'], [-1.5, 5, 'run'], [4.5, -1.6, 'run'], [1.6, 0, 'walk']];
/**
 * The ceiling. Every move: the authoring pipeline's slide limit (`slideLimit.mmPerSecond`, 20 mm a second). The start,
 * which the lab itself leaves at 31.1: that plus a tenth. The course: the lab's own total after its fix (481 mm) plus a tenth.
 * Before the stride lock's fixes the fox slid 218 mm a second starting and 9,287 mm over the course.
 */
const CEILING = { moveMmPerS: 20, startMmPerS: 34.2, courseMm: 529 };
const MOVES = ['start', 'walk straight', 'walk turning', 'gait change', 'run straight', 'stop', 'turn in place'];

it("the fox's planted feet slide under the ceiling over the World Lab's course, every move on the lock", async () => {
  const { man, clips } = await foxClips(), model = await foxModel(), stand = standOf(model, clips.get(man.base)!);
  const e = new V2Engine(man, clips, model, { random: seededRandom(7) }), b = e.body, node = e.object;
  e.hold(true); b.alive.on = false; b.actor.yaw = 0;
  for (let i = 0; i < 60; i++) e.update(STEP);
  const k = node.scale.y, M = new SlideMeter(FEET.map((n) => node.getObjectByName(n)!), stand, 4.5 / 1000, () => 0);
  M.unit = node.getWorldScale(new THREE.Vector3()).y;
  const legs: { gait: string; arrived: boolean }[] = [];
  for (const [ahead, left, gait] of LEGS) {
    const a = b.actor, y = a.yaw, gx = a.x + (Math.sin(y) * ahead + Math.cos(y) * left) * k, gz = a.z + (Math.cos(y) * ahead - Math.sin(y) * left) * k;
    let arrived = false;
    e.goTo({ x: gx, z: gz, gait: man.locomotion[gait]!.clip, then: () => { arrived = true; } });
    for (let s = 0; s < 40; s += STEP) {
      e.update(STEP); node.updateMatrixWorld(true);
      const T = e.travel;
      const standing = Math.abs(b.actor.speed) < 1e-3 * k && b.clipName === man.base; // off the lock and standing: rest, as the lab tags it
      M.sample(STEP, T?.active ? T.lock.tag() : standing ? 'rest' : 'on the clips', 0);
      if (arrived && !T?.active && Math.abs(b.actor.speed) < 1e-3 * k && b.clipName === man.base && !e.turn?.busy) break;
    }
    legs.push({ gait, arrived });
  }
  const rep = M.report(), course = Object.entries(M.tags).filter(([t]) => t !== 'rest' && t !== 'idle').reduce((s, [, v]) => s + v.slide * 1000, 0);
  console.log('FOX-SLIDE ' + JSON.stringify({ course_mm: Math.round(course), rep }));
  expect(legs.every((l) => l.arrived)).toBe(true);
  expect(Math.round(course)).toBeLessThanOrEqual(CEILING.courseMm);
  for (const m of MOVES) expect(rep[m], m).toBeDefined(); // every move made on the lock
  for (const [m, r] of Object.entries(rep)) {
    if (m === 'rest' || m === 'idle') continue;
    expect(r.mm_per_s, m).toBeLessThanOrEqual(m === 'start' ? CEILING.startMmPerS : CEILING.moveMmPerS);
  }
}, 600_000);
