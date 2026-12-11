/**
 * How fast a task clip plays. The energy stays in force and still sets the pace: the v2 day's stay scale
 * (`moods.ts` `ENERGY_STAY_SCALE`) inverted, so Hyper (the short stay) plays fastest and Calm slowest.
 * Idle has no stay scale there; it rests longer than Calm, so its rate is half of Calm's.
 */
import type { CompanionEnergy } from '@nakama/contracts/avatar';
import { ENERGY_STAY_SCALE } from './moods.ts';

export function taskPace(energy: CompanionEnergy): number {
  if (energy === 'idle') return (1 / ENERGY_STAY_SCALE.calm) / 2;
  return 1 / ENERGY_STAY_SCALE[energy];
}
