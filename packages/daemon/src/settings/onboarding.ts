import type { NakamaSettings } from './types.js';
import type { OnboardingState } from '@nakama/contracts/settings';
import { arrivalCard, type ArrivalNow } from '../onboarding/arrival.js';
export type { OnboardingRecord } from '@nakama/contracts/settings';

/** The one test for "first run owed", `onboardingNeeded`, lives beside the three facts in `facts.ts` so the
 *  settings store can read it without importing the Arrive card's CLI tree; it is re-exported here for every reader. */
export { onboardingNeeded } from './facts.js';
import { onboardingNeeded } from './facts.js';

/**
 * The first run's state. With `now` (the route always passes it) it also carries the Brain word, on every read, and
 * the Arrive card owed now (`../onboarding/arrival.ts`, which reads `now.wake` for its wake phrase); without it, only
 * whether a first run is needed.
 */
export function onboardingState(
  settings: Pick<NakamaSettings, 'profile' | 'onboarding'>,
  now?: ArrivalNow,
): OnboardingState {
  const base = { needed: onboardingNeeded(settings), completedAt: settings.onboarding?.completedAt ?? null };
  return now ? { ...base, arrival: arrivalCard(settings, now), brain: now.brain } : base;
}
