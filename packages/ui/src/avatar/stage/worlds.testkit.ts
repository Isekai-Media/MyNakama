// The library's worlds as the engine's tests read them. A shipped world comes from its own scene.json; the plain OBS
// stage (no geometry, nothing on it: the OBS world without its face-cam box) is built from the OBS world's real file,
// because V1 ships only the OBS world and the Stone one.
import { readFileSync } from 'node:fs';
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';

const WORLDS = new URL('../../../../../library/worlds/', import.meta.url);

/** A library world's manifest (`library/worlds/<id>/scene.json`), parsed fresh on every call. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const libraryWorld = (id: string): any => JSON.parse(readFileSync(new URL(`${id}/scene.json`, WORLDS), 'utf8'));

/** The plain OBS stage: the OBS world's manifest with no face-cam box, perch or spot, spawning at the origin. Its
 *  ground line, depth band, camera, lighting and sky are the OBS world's own. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function plainObsStage(): any {
  const { perches, obstacles, spots, ...rest } = libraryWorld(OBS_ENVIRONMENT_WORLD);
  return { ...rest, name: 'OBS Stage', spawn: { pos: [0, 0, 0], facing: 0 } };
}

