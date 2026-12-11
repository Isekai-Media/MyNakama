/**
 * Pins that a companion put on an OBS stage world faces the viewer. The failure it guards: a companion put on an OBS stage world turns its back to the viewer.
 *
 * Live (`/overlay/avatar?persona=tovar&world=obs_stage_grass`, also `obs_stage`, 1280x720 and 1920x1080): the same page without
 * a world reads placement heading 0 and shows D3 from the front; with any stage world the heading is pi and D3 stands with
 * its back to the camera (screenshots in the stage-proof evidence). Cause: `applyScene` keeps the standalone-companion
 * facing of 0 only when there is NO world (`standalone && !sc.world ? 0 : item.facing`), so with a world the placement's own
 * facing (pi, from `placeProps`) wins, though a stage world has no room to face into: the viewer is the camera.
 *
 * What this pin says: a standalone companion (no humanoid avatar) put on a stage world is placed facing the camera (0).
 * Cure shape: in `overlayScene.ts` the facing rule should read "standalone" and "the world is a v2 stage world (manifestVersion 2)"
 * rather than "no world"; keep green: overlayScene.test.ts, the persona scene paths with a v1 avatar world.
 */
import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({ fired: [] as any[] }));
vi.mock('../api/avatar.ts', async (original) => {
  const real = await original<typeof import('../api/avatar.ts')>();
  const world = { id: 'obs_stage_grass', name: 'OBS Stage - Grass', rel: 'worlds/obs_stage_grass/world.glb', meta: { manifestVersion: 2, stage: 'obs', ground: { style: 'grass', screenFraction: 0.05 }, camera: { fovDeg: 28, pitchDeg: 0 } } };
  const d3 = { id: 'd3', name: 'D3', rel: 'props/d3/prop.glb', meta: {}, anchors: [] };
  return {
    ...real,
    avatarAssetUrl: (rel: string) => '/asset/' + rel,
    creatureCardUrl: () => undefined,
    getAvatarWorlds: async () => ({ root: '', worlds: [world] }),
    getAvatarProps: async () => ({ root: '', props: [d3] }),
  };
});
vi.mock('../lib/daemon.ts', async (original) => ({ ...(await original<typeof import('../lib/daemon.ts')>()), daemonHttpUrl: (p: string) => p }));
vi.mock('../api/species.ts', () => ({ getSpecies: async () => { throw new Error('no daemon'); } }));

import { applyScene } from './overlayScene.ts';

describe('a standalone companion on an OBS stage world', () => {
  it('RED: is placed facing the camera', async () => {
    h.fired.length = 0;
    await applyScene({ world: 'obs_stage_grass', atmosphere: '', props: ['d3'] }, async (c) => { h.fired.push(c); }, true);
    const placed = h.fired.find((c) => c.cmd === 'scene' && Array.isArray(c.props));
    expect(placed).toBeTruthy();
    expect(placed.props[0].facing).toBe(0);
  });

  it('green guard: with no world it already faces the camera', async () => {
    h.fired.length = 0;
    await applyScene({ world: '', atmosphere: '', props: ['d3'] }, async (c) => { h.fired.push(c); }, true);
    const placed = h.fired.find((c) => c.cmd === 'scene' && Array.isArray(c.props));
    expect(placed.props[0].facing).toBe(0);
  });
});
