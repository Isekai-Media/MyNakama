import { isSceneBehaviour, type ObsSceneMapping, type SceneBehaviourId } from '../settings/obsScenes.js';

export type { ObsSceneEvent, ObsSceneSnapshot } from '@nakama/contracts/obs';

/** An unmapped name is logged once per service lifetime; text is passed as a structured log field. */
export class SceneBehaviourResolver {
  private readonly logged = new Set<string>();
  constructor(private readonly log: (scene: string) => void) {}
  resolve(scene: string | null, mapping: ObsSceneMapping): SceneBehaviourId {
    if (scene === null) return 'default';
    if (Object.hasOwn(mapping, scene) && isSceneBehaviour(mapping[scene])) return mapping[scene]!;
    // Bound memory when an external client keeps renaming scenes. Stop logging when full.
    if (!this.logged.has(scene) && this.logged.size < 1000) { this.logged.add(scene); this.log(scene); }
    return 'default';
  }
}
