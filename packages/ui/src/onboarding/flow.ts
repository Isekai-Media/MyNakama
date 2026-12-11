import { FIRST_RUN_STEPS, type FirstRunStep } from '@nakama/contracts/onboarding';

/**
 * The first run, in its set order: the logo; what to call you; streamer or not (and, on yes only, the
 * Streamer.bot and OBS setup); the brain; the voice; the companion; its persona; then "Meet <name> now?". The egg and
 * the hatch are not in it (their files stay, unreachable). The list is the contract's, so the daemon's log knows it.
 */
const ONBOARDING_STEPS = [...FIRST_RUN_STEPS, 'done'] as const;
export type OnboardingStep = FirstRunStep | 'done';

export const FIRST_STEP: OnboardingStep = 'intro';

/** What the flow's path depends on: only a streamer walks the setup steps. */
export interface FlowAnswers {
  streamer: boolean;
}

/** The steps that ask something of the user, shown as "1 of 7"; the logo and the streamer setup (its own count) are not. */
const COUNTED_STEPS: readonly string[] = ['name', 'streamer', 'brain', 'voice', 'companion', 'persona', 'meet'];

export function nextStep(step: OnboardingStep, answers: FlowAnswers = { streamer: false }): OnboardingStep {
  let i = ONBOARDING_STEPS.indexOf(step) + 1;
  if (ONBOARDING_STEPS[i] === 'streamerSetup' && !answers.streamer) i += 1;
  return ONBOARDING_STEPS[Math.min(i, ONBOARDING_STEPS.length - 1)]!;
}

export function progressOf(step: string): { index: number; total: number } | null {
  const i = COUNTED_STEPS.indexOf(step);
  return i < 0 ? null : { index: i + 1, total: COUNTED_STEPS.length };
}
