// The streamer's design for staying in frame (2026-11-14): a v2 companion takes its bounds from the OBS scene (the canvas is the
// edges, the floor is the bottom 5% of the canvas), knows whether it is in the scene, and leaving on purpose ("hide",
// "out of screen") is a state the leash never fights: it stays out until called back. The fox's tracked files only.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from '../host/stageHost.ts';
import { floorBand } from './v2Frame.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const WORLD = plainObsStage();
const fox = async () => { const { man, clips } = await foxClips(); return new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) }); };
const stage = async (w = 1920, h = 1080) => {
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D());
  const e = await fox();
  host.attachEngine(e);
  host.layout({ widthPx: w, heightPx: h });
  return { host, e };
};
const run = (host: StageHost, seconds: number, each?: () => void) => { for (let f = 0; f < seconds * 60; f++) { host.update(1 / 60); each?.(); } };

describe('a v2 companion on the OBS scene\'s frame', () => {
  it('keeps the scene\'s floor: the ground line is the bottom 5% of the canvas, the depth band comes back instead', async () => {
    for (const [w, h] of [[1920, 1080], [1280, 720], [2560, 1440]] as const) {
      const { host } = await stage(w, h);
      const f = host.v2Frame!;
      expect(f.groundLinePx).toBe(Math.round(0.05 * h));
      expect(f.walk!.z[0]).toBe(-0.3); // the scene's far edge
      expect(f.walk!.z[1]).toBeLessThan(0.3); // the near edge pulled back so the nearest body stays on screen
    }
    expect(floorBand([-0.3, 0.3], 1000, 480, 28, 0.5)).toEqual([-0.3, 0.3]); // room enough: the scene's band as it is
    expect(floorBand([-0.3, 0.3], 0, 480, 28, 0.5)).toEqual([-0.3, -0.3]); // never past the far edge
  });

  it('knows where it is: the engine line says in frame, from its first frame on', async () => {
    const { host } = await stage();
    run(host, 1);
    expect(host.v2Presence).toMatchObject({ where: 'inside', edge: null, away: null, region: { view: 'in_view', up: 'bottom' } });
    expect(host.engineState()!.stage).toEqual({ ...host.v2Presence, distance: 'default' }); // one region, the readout's and the state line's; the distance axis beside it
  });

  it('"hide": it walks out past a side, stays out until called back (the leash never pulls it in), then walks home and lives again', { timeout: 120_000 }, async () => {
    const { host, e } = await stage();
    run(host, 3);
    expect(host.leaveStage('right')).toEqual({ ok: true, edge: 'right' });
    expect(host.leaveStage()).toEqual({ ok: false, reason: 'away' }); // once is enough
    expect(host.v2Presence!.away).toBe(null); // the state is read on the next frame
    run(host, 1);
    expect(host.engineState()!.stage!.away).toBe('leaving');
    let t = 0;
    while (host.v2Presence!.away !== 'out' && t < 60 * 30) { host.update(1 / 60); t++; }
    expect(host.v2Presence).toMatchObject({ where: 'outside', edge: 'right', away: 'out', region: { view: 'out_of_view', words: 'out of view, past the right edge' } });
    let inside = 0;
    run(host, 60, () => { if (host.v2Presence!.where !== 'outside') inside++; });
    expect(inside).toBe(0); // a minute out, every frame out: it stays where it was sent
    expect(e.holding).toBe(true);
    expect(host.comeBack()).toBe(true);
    expect(host.comeBack()).toBe(false); // already on its way
    run(host, 1);
    expect(host.v2Presence!.away).toBe('returning');
    t = 0;
    while (host.v2Presence!.away !== null && t < 60 * 30) { host.update(1 / 60); t++; }
    expect(host.v2Presence).toMatchObject({ where: 'inside', edge: null, away: null, region: { view: 'in_view' } });
    expect(e.holding).toBe(false); // its life (and the leash) again
    let out = 0;
    run(host, 30, () => { if (host.v2Presence!.where === 'outside') out++; });
    expect(out).toBe(0);
  });

  it('with no side named it leaves by the nearer one; with no companion it is refused', async () => {
    const bare = new StageHost(obsPresenter(WORLD), new THREE.Object3D());
    expect(bare.leaveStage()).toEqual({ ok: false, reason: 'no-frame' });
    expect(bare.comeBack()).toBe(false);
    const { host, e } = await stage();
    run(host, 1);
    expect(host.leaveStage()).toEqual({ ok: true, edge: e.state.x >= 0 ? 'right' : 'left' });
  });
});
