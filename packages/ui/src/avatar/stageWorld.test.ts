// One dragon source, contract 3's `world` op: the overlay page swaps its stage world live from a
// world name, by the same resolution the page uses on load (the library's asset URL and manifest) and the same `scene`
// command, applied to THIS page's renderer only.
import { describe, it, expect } from 'vitest';
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';
import { stageWorldCommand, type StageWorldSource } from './stageWorld.ts';

const W = (id: string, rel: string, meta: Record<string, unknown> = { manifestVersion: 2, stage: 'obs' }) => ({ id, rel, meta });
const source = (over: Partial<StageWorldSource> = {}): StageWorldSource => ({
  worlds: async () => [W(OBS_ENVIRONMENT_WORLD, ''), W('obs_stage_stone', 'worlds/obs_stage_stone/world.glb', { manifestVersion: 2, stage: 'obs', camera: { mode: 'orbit' } })],
  assetUrl: (rel) => `http://d/asset?rel=${encodeURIComponent(rel)}`,
  ...over,
});

describe('stageWorldCommand', () => {
  it('a world name becomes the scene command the page fires on load: its asset URL, its manifest and its camera mode', async () => {
    expect(await stageWorldCommand('obs_stage_stone', source())).toEqual({
      cmd: 'scene', world: 'http://d/asset?rel=worlds%2Fobs_stage_stone%2Fworld.glb', scene: { manifestVersion: 2, stage: 'obs', camera: { mode: 'orbit' } }, camera: 'orbit',
    });
    // A world without geometry (rel '') keeps its empty asset URL (the stage takes its manifest, no world.glb).
    expect(await stageWorldCommand(OBS_ENVIRONMENT_WORLD, source())).toMatchObject({ cmd: 'scene', world: 'http://d/asset?rel=', camera: 'birdseye' });
  });

  it('a world the library does not have is null (nothing changes on stage)', async () => {
    expect(await stageWorldCommand('nowhere', source())).toBeNull();
  });
});
