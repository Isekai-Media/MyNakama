// The places a v2 body is told by name (v2Places.ts), pure; and the adapter's depth names against a stand-in engine
// that answers as the frozen depth contract does (the real engine: stageHost.placesV2.test.ts).
import { describe, expect, it } from 'vitest';
import { facecamThing, wallThings, xTarget, xZone } from './v2Places.ts';
import { NO_DEPTH, V2Commands, type V2CommandHost } from './v2Commands.ts';
import type { CompanionEngine, EngineDepth } from '../../companion/v2/engine.ts';
import { DEPTH, depthOfStep, depthStep } from '../../companion/v2/depth.ts';
import type { StageFrame } from '../space/frame.ts';

describe('places across the floor', () => {
  const range = [-2, 2] as const;
  it('a wall within reach, else the third', () => {
    expect([-2, -1.85, -1.5, -0.5, 0, 0.7, 1.5, 1.85, 2].map((x) => xZone(x, range))).toEqual(
      ['left_edge', 'left_edge', 'left', 'centre', 'centre', 'right', 'right', 'right_edge', 'right_edge']);
    expect(xZone(5, null)).toBe('centre');
  });
  it('each place has one target, and standing on it is that place', () => {
    for (const name of ['left_edge', 'left', 'centre', 'right', 'right_edge'] as const) expect(xZone(xTarget(name, range), range)).toBe(name);
    expect(xTarget('left_edge', range)).toBe(-2);
    expect(xTarget('right_edge', range)).toBe(2);
    expect(xTarget('centre', range)).toBeCloseTo(0);
  });
});

describe('the scene\'s walls and the camera', () => {
  it('two walls, worded by who shows the picture', () => {
    expect(wallThings('obs').map((w) => w.name)).toEqual(['left_wall', 'right_wall']);
    expect(wallThings('desktop')[1]).toEqual({ name: 'right_wall', kind: 'wall', lands: false, is: 'the right border of the screen: right_edge is right against it' });
  });
  it('the camera says where it sits; no rectangle, no camera', () => {
    expect(facecamThing({ x: 0, y: 0, w: 300, h: 200 }, { w: 1920, h: 1080 })!.is).toBe("the streamer's camera picture, over the left third of the picture, at the top");
    expect(facecamThing({ x: 800, y: 450, w: 300, h: 200 }, { w: 1920, h: 1080 })!.is).toContain('over the centre third of the picture, at the middle');
    expect(facecamThing(null, { w: 1920, h: 1080 })).toBeNull();
    expect(facecamThing({ x: 0, y: 0, w: 0, h: 0 }, { w: 1920, h: 1080 })).toBeNull();
  });
});

describe('the adapter\'s depth names, on an engine that answers as the frozen contract does', () => {
  // A stand-in for the depth layer: the same ladder, the same answers; `nearEnd` is the walls' limit (the range's end by default).
  const make = (opts: { nearEnd?: number; depth?: boolean } = {}) => {
    const asked: unknown[] = [];
    let target = 1;
    const end = opts.nearEnd ?? DEPTH.near, by = opts.nearEnd ? 'walls' as const : 'range' as const;
    const state = { clip: 'stand', place: 'stand', queue: [] as string[], reacting: false, x: 0, z: -0.2, yaw: 0, speed: 0 };
    const setDepth = (to: unknown): EngineDepth => {
      let want: number;
      if (to === 'default') want = 1;
      else if (to === 'closer' || to === 'further') want = depthOfStep(Math.round(depthStep(target)) + (to === 'closer' ? 1 : -1));
      else if (typeof to === 'number' && Number.isFinite(to)) want = to;
      else return { ok: false, reason: 'not-a-depth', target, step: depthStep(target), now: target };
      asked.push(to);
      target = Math.min(end, Math.max(DEPTH.far, want));
      const near = target >= end - 1e-9, far = target <= DEPTH.far + 1e-9;
      return { ok: true, target, step: depthStep(target), now: target, limit: near ? 'near' : far ? 'far' : null, held: (near && want > end) || (far && want < DEPTH.far), by: near ? by : far ? 'range' : null };
    };
    const engine = { clips: [{ name: 'walk', kind: 'gait', loop: true }], scale: { unit: 'metre', height: 0.5, length: 0.8, width: 0.3 }, state, going: false, goTo: () => { throw new Error('depth never walks'); }, ...(opts.depth === false ? {} : { setDepth }) } as unknown as CompanionEngine;
    const host: V2CommandHost = {
      engine: () => engine, frame: () => ({ walk: { x: [-2, 2], z: [-0.3, -0.09], taper: 0.5 } }) as unknown as StageFrame, presence: () => null, away: () => null,
      leave: () => ({ ok: false, reason: 'no-frame' }), comeBack: () => false, energy: () => 'calm', setEnergy: () => ({ ok: true, reason: '' }),
      speaking: () => false, log: () => undefined,
    };
    return { v2: new V2Commands(host), asked, at: () => target };
  };
  const start = (v2: V2Commands, name: string) => v2.options().find((o) => o.name === name)!.start();

  it('the stage\'s own names lead the list, so a bounded reader never cuts them', () => {
    expect(make().v2.options().filter((o) => o.field === 'action').map((o) => o.name)).toEqual(
      ['hide', 'come_back', 'closer', 'further', 'nearest', 'farthest', 'default_depth', 'patrol', 'swoop', 'circle', 'showcase', 'close_up', 'walk']);
  });

  it('one step at a time, each end by name, and back to the default; an ask that changes nothing says why', () => {
    const { v2, asked, at } = make();
    expect(start(v2, 'closer')).toEqual({ ok: true, reason: 'comes closer' });
    expect(at()).toBeCloseTo(depthOfStep(1));
    expect(v2.moveHost().where().activity).toBe('stand (1 step closer than its default distance)');
    expect(start(v2, 'nearest')).toEqual({ ok: true, reason: 'comes right up to the screen' });
    expect(at()).toBe(DEPTH.near);
    expect(start(v2, 'nearest')).toEqual({ ok: false, reason: 'already as near as it goes' });
    expect(start(v2, 'closer')).toEqual({ ok: false, reason: 'already as near as it goes' });
    expect(start(v2, 'default_depth')).toEqual({ ok: true, reason: 'goes back to its default distance' });
    expect(start(v2, 'default_depth')).toEqual({ ok: false, reason: 'already at its default distance' });
    expect(v2.moveHost().where().activity).toBe('stand');
    expect(start(v2, 'further')).toEqual({ ok: true, reason: 'goes further away' });
    expect(start(v2, 'farthest')).toEqual({ ok: true, reason: 'goes all the way back' });
    expect(at()).toBe(DEPTH.far);
    expect(v2.moveHost().where().activity).toBe('stand (4 steps further than its default distance)');
    expect(start(v2, 'further')).toEqual({ ok: false, reason: 'already as far as it goes' });
    expect(start(v2, 'farthest')).toEqual({ ok: false, reason: 'already as far as it goes' });
    expect(asked).toEqual(['closer', DEPTH.near, DEPTH.near, 'closer', 'default', 'default', 'further', DEPTH.far, 'further', DEPTH.far]);
  });

  it('where the walls leave no more room, the near end is the stage\'s, and it is said so', () => {
    const { v2, at } = make({ nearEnd: 1.4 });
    expect(start(v2, 'nearest')).toEqual({ ok: true, reason: 'comes right up to the screen' });
    expect(at()).toBe(1.4);
    expect(start(v2, 'closer')).toEqual({ ok: false, reason: 'already as near as this stage has room for' });
  });

  it('a body with no depth method offers no depth name and no swoop', () => {
    const { v2 } = make({ depth: false });
    expect(v2.options().filter((o) => o.refuse === NO_DEPTH).map((o) => o.name)).toEqual(['closer', 'further', 'nearest', 'farthest', 'default_depth', 'swoop', 'circle', 'close_up']);
    expect(start(v2, 'closer')).toEqual({ ok: false, reason: NO_DEPTH });
  });
});
