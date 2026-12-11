import type { SceneBehaviourId } from '@nakama/contracts/obs';
import type { CompanionEnergy, CompanionRange } from './directorSpec.ts';

export type SceneGaze = 'cursor' | 'camera' | 'none' | [number, number] | null;
/** A temporary layer; user preferences continue changing underneath it. No animation or voice command. */
export class SceneBehaviour {
  private energy: CompanionEnergy = 'calm';
  private range: CompanionRange = 'everywhere';
  private gaze: SceneGaze = null;
  private behaviour: SceneBehaviourId = 'default';
  preferences(energy: CompanionEnergy, range: CompanionRange): void { this.energy = energy; this.range = range; }
  look(gaze: SceneGaze): void { this.gaze = gaze; }
  scene(behaviour: SceneBehaviourId): void { this.behaviour = behaviour; }
  resolve(): { energy: CompanionEnergy; range: CompanionRange; gaze: SceneGaze } {
    switch (this.behaviour) {
      case 'idle-away': return { energy: 'idle', range: 'ground', gaze: null };
      case 'watching-game': return { energy: 'calm', range: 'ground', gaze: null };
      case 'conversational': return { energy: 'calm', range: 'ground', gaze: 'camera' };
      default: return { energy: this.energy, range: this.range, gaze: this.gaze };
    }
  }
}
