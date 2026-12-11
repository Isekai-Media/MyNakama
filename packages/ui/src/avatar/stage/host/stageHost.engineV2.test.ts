// Port S3: the stage drives a v2 companion only through the CompanionEngine seam: it steps it every update, hands it
// the energy, lets it go on detach, and the v1 paths never see it.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { BaseSet } from '../../companion/v2/baseSet.ts';
import { buildRoads, route } from '../../companion/v2/routes.ts';

const fox = async () => { const { man, clips } = await foxClips(); return new V2Engine(man, clips, await foxSkeleton()); };

describe('StageHost with a v2 companion', () => {
  it('steps it through the seam, gives it the energy, and the v1 stage is untouched', async () => {
    const host = new StageHost(obsPresenter(), new THREE.Object3D());
    const e = await fox();
    host.setEnergy('hyper', 'everywhere');
    host.attachEngine(e);
    expect(host.engine).toBe(e);
    expect(e.energy).toBe('hyper');
    expect(host.companion).toBeNull();
    const clips = new Set<string>();
    // Eight seconds, not five: a Hyper tour may open on one sprint or hunt_sprint leg of up to 5.23 s (52 of 2000 seeded
    // tours), and five seconds then saw one clip. Eight: 0 of 2000 see one clip, 0 of 2000 play a clip outside the set.
    for (let i = 0; i < 60 * 8; i++) { host.update(1 / 60); clips.add(e.state.clip); }
    // The tour, stepped by the stage, at hyper: the shipped fox (package 1.1.0, labelled) draws it by the base set's rule,
    // so every clip played is one its Hyper day may play, a loop a pick lands on, its base, or a road between those places
    // (a pick in another row, groom on the sit row, is reached over its transitions: stand_to_sit; routes.ts).
    const { man } = await foxClips();
    const day = new Set([man.base, ...new BaseSet(man).plays('hyper', 'everywhere'), ...man.clips.filter((c) => !c.loop && c.to).map((c) => c.to!)]);
    const roads = buildRoads(man), places = [...new Set(man.clips.filter((c) => day.has(c.name)).flatMap((c) => (c.loop ? [c.name] : [c.from, c.to])).filter((p): p is string => !!p))];
    const allowed = new Set([...day, ...places.flatMap((a) => places.flatMap((b) => route(roads, a, b) ?? []))]);
    expect(clips.size).toBeGreaterThan(1);
    for (const c of clips) expect(allowed.has(c), c).toBe(true);
    host.setEnergy('calm', 'everywhere');
    expect(e.energy).toBe('calm');
    expect(host.interrupt('follow').outcome).toBe('ignored'); // reactions reach a v2 body in S5
  });

  it('holds one companion: a second engine is refused; detach lets it go', async () => {
    const host = new StageHost(obsPresenter(), new THREE.Object3D());
    const e = await fox();
    host.attachEngine(e);
    host.attachEngine(await fox());
    expect(host.engine).toBe(e);
    host.detach();
    expect(host.engine).toBeNull();
  });
});

// The Studio's engine line and the stage frame.
describe('StageHost with a v2 companion: the engine line and the frame', () => {
  it('reports the engine state from the v2 body: its energy and clip, and only what it knows (no phase, no reactions)', async () => {
    const host = new StageHost(obsPresenter(), new THREE.Object3D());
    expect(host.engineState()).toBeNull(); // no companion yet
    const e = await fox();
    host.setEnergy('lively', 'everywhere');
    host.attachEngine(e);
    host.update(1 / 60);
    expect(host.engineState()).toEqual({ energy: 'lively', clip: e.state.clip, idlePhase: null, reactions: { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 }, lastManeuver: null });
    host.detach();
    expect(host.engineState()).toBeNull();
  });

  it('lays the stage out for it: a camera, the frame, and the frame\'s walk region as its roam', async () => {
    const host = new StageHost(obsPresenter(), new THREE.Object3D());
    expect(host.layout({ widthPx: 1920, heightPx: 1080 })).toBeNull(); // nothing to frame
    const e = await fox();
    host.attachEngine(e);
    const cam = host.layout({ widthPx: 1920, heightPx: 1080 });
    const f = host.v2Frame!;
    expect(cam).not.toBeNull();
    expect(cam!.distance).toBeCloseTo(f.distance);
    expect(f.pxPerUnit * e.scale.height).toBeCloseTo(240); // the fox's 0.5 m stands 240 px tall, as the D3's card does
    expect(f.walk).not.toBeNull();
    expect(e.body.roam).toEqual({ x: f.walk!.x, z: f.walk!.z, taper: f.walk!.taper });
    host.detach();
    expect(host.v2Frame).toBeNull();
  });
});
