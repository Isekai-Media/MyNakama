import { type ObsSceneEnergies, type ObsSceneMapping, parseObsSceneEnergies, parseObsScenes } from '@nakama/contracts/obs';
export { isSceneBehaviour, isSceneName, MAX_SCENES, type ObsSceneEnergies, type ObsSceneMapping, parseObsSceneEnergies, parseObsScenes, type SceneBehaviourId } from '@nakama/contracts/obs';

/** Old or malformed files opt out safely. */
export function readObsScenes(raw: unknown): ObsSceneMapping {
  try { return parseObsScenes(raw); } catch { return {}; }
}

/** The energy column of an old or malformed file is no column. */
export function readObsSceneEnergies(raw: unknown): ObsSceneEnergies {
  try { return parseObsSceneEnergies(raw); } catch { return {}; }
}
