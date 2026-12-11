// The renderer's two flags reach a v2 body's Idle life through the stage, once a frame: its own
// voice ('speaking') before being spoken to ('listening', the renderer's speaking-or-listening), else neither; and the
// viewer's point for its look at the viewer.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxModel } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';

const VIEWER = { x: 0.4, y: 1.1, z: 3 };

describe('the stage tells a v2 body when it speaks or is spoken to', () => {
  it("passes 'speaking', 'listening' or null, and the viewer, each frame", async () => {
    const { man, clips } = await foxClips();
    const e = new V2Engine(man, clips, await foxModel(), { random: seededRandom(5) });
    const host = new StageHost(obsPresenter(), new THREE.Object3D(), { viewer: () => VIEWER });
    host.attachEngine(e);
    const said: (string | null)[] = [], seen: unknown[] = [];
    e.setAttend = (v) => { said.push(v); };
    e.setViewer = (at) => { seen.push(at); };
    const frame = (speaking: boolean, spoken: boolean) => { host.speech({ speaking, level: speaking ? 0.5 : 0, live: true }); host.spokenTo(speaking || spoken); host.update(1 / 60); };
    frame(false, false); frame(false, true); frame(true, true); frame(false, false);
    // the renderer gives `speech` and `spokenTo` before `update`: each frame's value is that frame's
    expect(said).toEqual([null, 'listening', 'speaking', null]);
    expect(seen.at(-1)).toEqual(VIEWER);
  }, 30_000);
});
