// The fox stays over its placement. A turn clip carries only the yaw: the placement does
// not glide while it plays, and at its end the Root stands over the placement where the turn began (machine.ts: "shifts
// the placement so the Root stays put"): a goal behind it, asked lying down, walks off, stops and turns, and the turn
// waits for the walk's glide to end. On the cut the turn carried the glide (26 mm) and the fox ended the turn that far
// toward the camera, its Root with it. And a rest of the life begun outside its roam region (the
// spawn on the plain OBS stage lies 0.088 m in front of the region's near edge) walks inside first. The fox's tracked
// files only, seeded.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { V2Engine } from './engine.ts';
import { FOX_FEET, foxClips, foxSkeleton, standOf } from './testkit.ts';
import { SlideMeter } from './turn/slide.ts';
import { seededRandom } from '../machine.ts';
import { inRoam, type RoamBounds } from '../behaviour.ts';

const STEP = 1 / 30;
/** The plain OBS stage's walk region for the fox at 1920x1080 (stage/v2Frame.ts lays it; the film's camera). */
const OBS_STRIP: RoamBounds = { x: [-1.41, 1.41], z: [-0.3, -0.088], taper: 0.443 };
/** A turn on the spot moves the placement at most this much (metres): the yaw only. */
const TURN_HOLD_M = 0.005;
/**
 * The fox's clip turn (the stride lock turning it with its own turn clip, `turn/fox.json` `clipBelowDeg` 20) is held by
 * its planted feet, not by its placement: the clip's root motion carries the body about 31 mm, the World Lab's own turn
 * "turned by the clip's own feet", and holding the Root there would slide the feet by as much. So for that turn ONLY, the
 * pin is planted-foot slide (turn/slide.ts, the lab's slide.js) at or under the fox's turn-in-place figure on the lab's
 * course (foxSlide.test.ts, no-slide round 1), mm a second. Every other turn keeps TURN_HOLD_M. Master, 2026-12-11 (no-slide
 * round 2): "a fox clip turn on planted feet is measured by planted-foot slide, not by Root glide". Measured here (seed 3, 30
 * steps a second, 3 clip turns): 0.3 mm a second, worst plant 2.2 mm, the placement carried 30.8 mm by the clip.
 */
const CLIP_TURN_SLIDE_MM_S = 8.0;

const fox = async (seed: number) => {
  const { man, clips } = await foxClips(), node = await foxSkeleton();
  new THREE.Group().add(node);
  return new V2Engine(man, clips, node, { random: seededRandom(seed) });
};
const isTurn = (c: string) => c === 'turn_left' || c === 'turn_right';
/** A turn on the spot: a turn clip, or the stride lock's own turn (it carries the body on the stand: `state.clip` reads `stand`). */
const turning = (e: V2Engine) => isTurn(e.state.clip) || (!!e.travel?.active && e.travel.tag() === 'turn in place');
/** The stride lock's clip turn (its turn clip's own root motion carries the body; the stepped turn has a `total`). */
const clipTurn = (e: V2Engine) => !!e.travel?.active && e.travel.tag() === 'turn in place' && !!e.travel.lock.turn && e.travel.lock.turn.total === undefined;

describe('the fox stays over its placement', () => {
  it('a goal behind it, asked lying down: every turn on the way holds its placement, and ends with the Root over it', { timeout: 60_000 }, async () => {
    const e = await fox(3), b = e.body, node = e.object, root = node.getObjectByName('Root')!;
    const { man } = await foxClips(), stand = standOf(node, (await foxClips()).clips.get(man.base)!);
    const meter = new SlideMeter(FOX_FEET.map((n) => node.getObjectByName(n)!), stand, 4.5 / 1000, () => 0);
    expect(e.play('lie').ok).toBe(true);
    for (let f = 0; f < 30 * 20 && !(e.state.clip === 'lie' && !e.state.queue.length); f++) e.update(STEP);
    expect(e.state.clip).toBe('lie');
    const z0 = b.actor.z; // it faces the camera (yaw 0, +z); the goal is behind it
    expect(Math.abs(b.actor.yaw)).toBeLessThan(1e-6);
    let arrived = false, maxZ = z0, turns = 0, clipTurns = 0, glide = 0, rootOff = 0, clipGlide = 0, from: THREE.Vector3 | null = null, byClip = false;
    const rest = root.position.clone(); // the Root's rest in the rig (the clips carry it there at a stand)
    e.goTo({ x: 0, z: z0 - 0.6, then: () => { arrived = true; } });
    for (let f = 0; f < 30 * 30 && !arrived; f++) {
      const was = turning(e);
      e.update(STEP);
      maxZ = Math.max(maxZ, b.actor.z);
      node.updateMatrixWorld(true);
      meter.unit = node.getWorldScale(new THREE.Vector3()).y;
      meter.sample(STEP, clipTurn(e) ? 'clip turn' : 'other', 0);
      const now = turning(e);
      if (!was && now) { from = node.position.clone(); turns++; byClip = false; }
      if (now && clipTurn(e) && !byClip) { byClip = true; clipTurns++; }
      if (was && !now && from && byClip) { clipGlide = Math.max(clipGlide, Math.hypot(node.position.x - from.x, node.position.z - from.z)); from = null; }
      if (was && !now && from) {
        glide = Math.max(glide, Math.hypot(node.position.x - from.x, node.position.z - from.z));
        // Where the Root belongs: its rest in the rig, turned by the new heading, over the placement the turn began on.
        const r = root.getWorldPosition(new THREE.Vector3()), over = node.localToWorld(rest.clone()).sub(node.position).add(from);
        rootOff = Math.max(rootOff, Math.hypot(r.x - over.x, r.z - over.z));
        from = null;
      }
    }
    const slid = meter.report()['clip turn'];
    console.log(`OVER-PLACEMENT behind from lying: ${turns} turns (${clipTurns} the fox's clip turn: planted feet slide ${slid?.mm_per_s ?? '-'} mm/s, worst plant ${slid?.worst_mm_one_plant ?? '-'} mm, placement carried ${(clipGlide * 1000).toFixed(1)} mm), placement glide in any other turn ${(glide * 1000).toFixed(1)} mm, Root off its placement at a turn's end ${(rootOff * 1000).toFixed(1)} mm, furthest toward the camera ${((maxZ - z0) * 1000).toFixed(1)} mm`);
    expect(arrived).toBe(true);
    expect(turns).toBeGreaterThan(0); // it turned to the goal on the spot, once it had stopped
    expect(glide).toBeLessThanOrEqual(TURN_HOLD_M);
    expect(rootOff).toBeLessThanOrEqual(TURN_HOLD_M);
    if (clipTurns) expect(slid!.mm_per_s).toBeLessThanOrEqual(CLIP_TURN_SLIDE_MM_S);
  });

  it('a rest of the life begun in front of its region (the OBS spawn) walks inside first: every rest held a second is inside', { timeout: 120_000 }, async () => {
    // The film's seed 19 opened its lively day with `sleep` 17 s at the spawn, and its `wake` dipped out of the frame there.
    for (const rest of ['sleep', 'lie', 'sit', 'stand']) {
      const e = await fox(3);
      e.setRoam(OBS_STRIP);
      e.body.setTour([[rest, 8], ['stand', 2]]);
      expect(inRoam(OBS_STRIP, e.state.x, e.state.z)).toBe(false); // spawned at the anchor, z 0
      const man = (await foxClips()).man, seed = rest;
      // A turn on the spot is not a rest: under the stride lock `state.clip` reads `stand` while it turns (the dragon's
      // contract), so the pin reads the lock's turn signal, as pin (a) does.
      const doing = () => (turning(e) ? 'turn' : e.state.clip);
      let clip = doing(), held = 0, rests = 0, outside = 0, firstOut = '';
      for (let f = 0; f < 30 * 30; f++) {
        e.update(STEP);
        if (doing() !== clip) { clip = doing(); held = 0; } else held += STEP;
        const m = man.clips.find((c) => c.name === clip);
        if (m?.loop && m.kind === 'posture' && held >= 1) {
          rests++;
          if (!inRoam(OBS_STRIP, e.state.x, e.state.z)) { outside++; firstOut ||= `${(f * STEP).toFixed(2)} s ${clip} at ${e.state.x.toFixed(3)},${e.state.z.toFixed(3)}`; }
        }
      }
      console.log(`OVER-PLACEMENT a day of ${seed}: ${outside} of ${rests} rest frames outside the region${firstOut ? `, first ${firstOut}` : ''}`);
      expect(rests).toBeGreaterThan(0);
      expect(outside).toBe(0);
    }
  });
});
