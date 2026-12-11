/**
 * A mapped scene sets its energy. When OBS switches to a scene the streamer gave an energy, that energy is asked of
 * the body once, through the body's one checked door (`CompanionBody.move`), as an energy and nothing else. This
 * code path writes the source `scene` itself; the request it builds never carries one.
 *
 * A scene with no energy asks for nothing: the energy in force stays until a mapped scene or the streamer changes
 * it. A scene never asks for an action or a place, and nothing here speaks or reaches a brain.
 */
import type { MoveCheck, MoveRequest } from '@nakama/contracts/body';
import type { ObsSceneSnapshot } from '@nakama/contracts/obs';

interface SceneEnergyDeps {
  /** The body's checked door. The second argument is fixed by this module. */
  move: (req: MoveRequest, source: 'scene') => MoveCheck;
}

export class SceneEnergy {
  private latest: ObsSceneSnapshot | null = null;
  /** The scene and energy last handed to the body, so the same scene is not asked twice. */
  private asked: string | null = null;

  constructor(private readonly deps: SceneEnergyDeps) {}

  /** One status snapshot, on every change of it. */
  apply(snapshot: ObsSceneSnapshot): void {
    this.latest = snapshot;
    const { scene, energies } = snapshot;
    const energy = snapshot.state === 'connected' && scene !== null && Object.hasOwn(energies, scene) ? energies[scene]! : null;
    if (scene === null || energy === null) { this.asked = null; return; }
    const key = JSON.stringify([scene, energy]);
    if (key === this.asked) return;
    const outcome = this.deps.move({ field: 'energy', name: energy }, 'scene');
    // With no body to take it, it is asked again when one connects; any other answer is final for this scene.
    this.asked = outcome === 'not connected' ? null : key;
  }

  /** A body connected: it has not heard the scene in force, so that scene's energy is asked again. */
  bodyConnected(): void {
    this.asked = null;
    if (this.latest) this.apply(this.latest);
  }
}
