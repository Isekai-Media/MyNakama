// The floors trimmed (slice C, criterion 5): the plane, cloud, grass, snow and wood
// strips are no longer what the engine offers an OBS stage; stone stays. A saved or linked choice of a removed floor still
// loads, without error, as the OBS environment (its stage, no floor of its own), never as a failed world.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TRIMMED_FLOOR_WORLDS, STUDIO_WORLDS, OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';
import { OBS_FLOOR_STYLES, obsFloorTrimmed } from '../../contracts/world.ts';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { stageWorldCommand, type StageWorldSource } from '../../stageWorld.ts';
import { libraryWorld as world, plainObsStage } from '../worlds.testkit.ts';

/** A retired floor's manifest, built from the plain OBS stage with its ground style (`obs_stage_<style>`): the retired
 *  folders are deleted, so no test reads them from disk. */
const trimmedFloor = (id: string) => { const base = plainObsStage(); return { ...base, ground: { ...base.ground, style: id.slice('obs_stage_'.length) } }; };

describe('the OBS floors the engine still shows', () => {
  it('stone and none only; every trimmed floor world is a trimmed floor, every studio world is not', () => {
    expect(OBS_FLOOR_STYLES).toEqual(['stone', 'none']);
    for (const id of TRIMMED_FLOOR_WORLDS.filter((w) => w !== 'obs_stage')) expect(obsFloorTrimmed(trimmedFloor(id)), id).toBe(true);
    for (const id of STUDIO_WORLDS) expect(obsFloorTrimmed(world(id)), id).toBe(false);
    expect(obsFloorTrimmed(plainObsStage())).toBe(false); // the plain stage has no floor to trim
    const grassElsewhere = { ...plainObsStage(), stage: 'desktop', ground: { ...plainObsStage().ground, style: 'grass' } };
    expect(obsFloorTrimmed(grassElsewhere)).toBe(false); // only an OBS stage's floor is trimmed
  });

  it('a removed floor loads as the OBS environment: no geometry, no floor, no error', () => {
    const logs: string[] = [];
    const host = new StageHost(obsPresenter(), new THREE.Object3D(), { log: (_l: string, m: string) => logs.push(m), loadWorld: () => { throw new Error('no floor is loaded'); } } as never);
    expect(host.takeManifest('http://d/asset?rel=worlds%2Fobs_stage_wood%2Fworld.glb', trimmedFloor('obs_stage_wood'))).toBe(true);
    expect(host.worldLoad).toEqual({ state: 'none' });
    expect(logs.some((m) => m.includes("the 'wood' floor is no longer offered"))).toBe(true);
    expect(logs.some((m) => m.startsWith('stage world refused'))).toBe(false);
  });

  it('a trimmed floor or the plain stage asked by name (a saved choice, a studio op) resolves to the OBS environment world', async () => {
    const src: StageWorldSource = { worlds: async () => [{ id: OBS_ENVIRONMENT_WORLD, rel: 'obs-env', meta: { manifestVersion: 2, stage: 'obs' } }], assetUrl: (rel) => `u:${rel}` };
    expect(TRIMMED_FLOOR_WORLDS).toContain('obs_stage');
    for (const id of TRIMMED_FLOOR_WORLDS) expect(await stageWorldCommand(id, src), id).toMatchObject({ cmd: 'scene', world: 'u:obs-env', scene: { stage: 'obs' } });
  });
});
