// The leash: with a roam region, the authoring pipeline's tour
// keeps its body inside it, by the body's own goTo; without one, the tour is the authoring pipeline's (tour.film.test.ts pins it).
// The fox's tracked files only.
import { describe, expect, it } from 'vitest';
import { V2Engine } from './engine.ts';
import { foxClips, foxSkeleton } from './testkit.ts';
import { seededRandom } from '../machine.ts';
import { inRoam, type RoamBounds } from '../behaviour.ts';

const STRIP: RoamBounds = { x: [-1.2, 1.2], z: [-0.3, 0.3], taper: 0.9 };
const fox = async (seed: number) => { const { man, clips } = await foxClips(); return new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(seed) }); };

describe('the v2 tour on a leash', () => {
  it('a whole lap of the tour on a strip as deep as the OBS stage stays inside it, and still plays its moves', { timeout: 60_000 }, async () => {
    const e = await fox(3);
    e.setRoam(STRIP);
    const clips = new Set<string>(), walked = new Set<string>();
    let outside = 0, frames = 0;
    for (let f = 0; f < 60 * 120; f++) {
      e.update(1 / 60);
      clips.add(e.state.clip);
      if (e.travel?.active) walked.add(e.travel.tag());
      frames++;
      if (!inRoam({ x: [STRIP.x[0] - 0.35, STRIP.x[1] + 0.35], z: [STRIP.z[0] - 0.12, STRIP.z[1] + 0.12], taper: STRIP.taper }, e.state.x, e.state.z)) outside++;
    }
    expect(frames).toBe(7200);
    expect(outside).toBe(0); // its anchor never past the region by more than a stop's overshoot (the frame keeps a body length clear)
    // A companion that lands (the fox, `ground.land`) walks a short lap under the stride lock, on planted feet, where
    // the run clip slid (short laps walk under the lock). Its run is
    // then the lock's walk, on the walk clip; the lock must have walked a lap, started and stopped.
    const lands = !!e.travel?.lands;
    for (const c of ['walk', 'run', 'sprint', 'sit', 'lie', 'sleep']) if (!(c === 'run' && lands)) expect(clips.has(c), c).toBe(true);
    if (lands) for (const t of ['start', 'walk straight', 'stop']) expect(walked.has(t), t).toBe(true);
  });

  it('roams free without a region, as the authoring pipeline\'s page does with its follow camera (it leaves this strip)', { timeout: 60_000 }, async () => {
    const e = await fox(3);
    let left = false;
    for (let f = 0; f < 60 * 60 && !left; f++) { e.update(1 / 60); left = !inRoam(STRIP, e.state.x, e.state.z); }
    expect(left).toBe(true);
  });
});
