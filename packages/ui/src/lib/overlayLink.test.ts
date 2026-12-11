import { expect, it } from 'vitest';
import { companionPersona, obsStageWorlds, overlayUrl, stageLabel, stageWorldFor } from './overlayLink.ts';

const persona = (id: string, enabled: boolean) => ({ id, avatar: { enabled } }) as never;
const world = (id: string, name: string, rel = '') => ({ id, name, rel, meta: {} }) as never;

it('the companion is the persona with the avatar on, else the first', () => {
  expect(companionPersona([persona('a', false), persona('d3', true)])).toBe('d3');
  expect(companionPersona([persona('a', false)])).toBe('a');
  expect(companionPersona([])).toBeNull();
});

it('the overlay link names the companion and the stage world, on the daemon\'s own address', () => {
  expect(overlayUrl({ host: '127.0.0.1', port: 3737 }, { persona: 'd3', world: 'obs_stage_wood' }))
    .toBe('http://127.0.0.1:3737/overlay/avatar?persona=d3&world=obs_stage_wood');
  expect(overlayUrl({ host: '127.0.0.1', port: 3737 }, { persona: 'd3', world: null }))
    .toBe('http://127.0.0.1:3737/overlay/avatar?persona=d3');
  expect(overlayUrl({ host: '127.0.0.1', port: 3737 }, { persona: null, world: null }))
    .toBe('http://127.0.0.1:3737/overlay/avatar');
});

it('offers only the styled OBS stage worlds, by id, with short labels; there is no Plain stage (V1 library cut)', () => {
  const worlds = [world('obs_stage_stone', 'OBS Stage - Stone'), world('some_room', 'Some Room', 'worlds/some_room/world.glb'), world('obs_stage_facecam', 'OBS Stage - Face Cam'), world('obs_stage', 'OBS Stage')];
  expect(obsStageWorlds(worlds).map((w: { id: string }) => w.id)).toEqual(['obs_stage_facecam', 'obs_stage_stone']);
  expect(stageLabel(world('obs_stage_stone', 'OBS Stage - Stone'))).toBe('Stone');
  expect(stageLabel(world('obs_stage', 'OBS Stage'))).not.toBe('Plain');
});

it('a world named in the link is applied, a manifest-only OBS stage included (the engine takes v2 stages on the scene command)', () => {
  const worlds = [world('some_room', 'Some Room', 'worlds/some_room/world.glb'), world('obs_stage_stone', 'OBS Stage - Stone')];
  expect(stageWorldFor('some_room', worlds)).toEqual({ apply: 'some_room' });
  expect(stageWorldFor('obs_stage_stone', worlds)).toEqual({ apply: 'obs_stage_stone' });
  expect(stageWorldFor('nope', worlds)).toEqual({ apply: null });
  expect(stageWorldFor(null, worlds)).toEqual({ apply: null });
});
