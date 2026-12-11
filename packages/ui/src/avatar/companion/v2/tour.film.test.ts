// The film harness (port S3): the fox plays the authoring pipeline's `cycle.tour` in Nakama, and its clip sequence matches
// the authoring pipeline's step for step, frame for frame. The golden (fixtures/darkfox-tour.golden.json) is a headless run of
// the authoring pipeline's own kit.js (fixtures/kitrun/run.mjs): the same real clip GLBs, its blending on, a fixed 1/60 s a frame, two full
// tours; each entry is [clip, the frame it started on]. The authoring pipeline starts the body at x 0, z 0 facing yaw 90 degrees.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { V2Engine } from './engine.ts';
import { foxClips, foxSkeleton } from './testkit.ts';

interface Golden { trail: [string, number][]; steps: [number, number][]; at: [number, number, number] }
const golden = JSON.parse(readFileSync(new URL('./fixtures/darkfox-tour.golden.json', import.meta.url), 'utf8')) as Golden;

describe('the fox on its tour, against the authoring pipeline', () => {
  it('plays the authoring pipeline\'s clip sequence step for step, on the same frames, and ends where it ends', async () => {
    const { man, clips } = await foxClips();
    const object = await foxSkeleton();
    object.rotation.y = Math.PI / 2;
    const engine = new V2Engine(man, clips, object);
    const last = golden.trail[golden.trail.length - 1]![1];
    const trail: [string, number][] = [[engine.state.clip, 0]];
    const steps: [number, number][] = [];
    let step = -2;
    for (let f = 1; f <= last; f++) {
      engine.update(1 / 60);
      const s = engine.state;
      if (s.clip !== trail[trail.length - 1]![0]) trail.push([s.clip, f]);
      if (engine.body.tour.i !== step) { step = engine.body.tour.i; steps.push([step, f]); }
    }
    // The golden is of the fox that ships: every clip step of its own tour is in the authoring pipeline's trail (a golden recorded on an
    // older import, before a step was added, fails here, not by a count pinned by hand).
    const played = new Set(golden.trail.map(([c]) => c));
    expect(man.cycle.tour.map(([c]) => c).filter((c) => c[0] !== '@' && !played.has(c))).toEqual([]);
    expect(trail).toEqual(golden.trail);
    expect(steps).toEqual(golden.steps.slice(0, steps.length));
    const r = (v: number) => +v.toFixed(4), s = engine.state;
    expect([r(s.x), r(s.z), r(s.yaw)]).toEqual(golden.at);
  }, 30_000);
});
