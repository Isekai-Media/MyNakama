import { daemonHttpUrl } from '../lib/daemon.ts';
import type { OnboardingState } from '@nakama/contracts/settings';
import {
  ONBOARDING_ARRIVED_PATH, ONBOARDING_LOG_PATH, ONBOARDING_MEET_PATH,
  type ArrivalCard, type FirstMeetingAnswer, type FirstMeetingBody, type FirstRunLogLine, type MeetAnswer,
} from '@nakama/contracts/onboarding';

export type { OnboardingState, FirstMeetingAnswer, ArrivalCard, FirstRunLogLine, MeetAnswer };

async function onboardingRequest(path: string, init?: RequestInit): Promise<OnboardingState> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      detail = body.message ?? body.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return (await res.json()) as OnboardingState;
}

/** Whether this install still needs its first run. */
export function getOnboarding(signal?: AbortSignal): Promise<OnboardingState> {
  return onboardingRequest('/api/onboarding', { signal });
}

/** Keep the answers as the companion's first memory (on this machine only) and remember done. `micRefused`: the egg
 *  asked for the mic and got none, so the answers were typed. */
export function completeOnboarding(answers: FirstMeetingAnswer[], micRefused = false): Promise<OnboardingState> {
  const body: FirstMeetingBody = micRefused ? { answers, micRefused } : { answers };
  return onboardingRequest('/api/onboarding/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** The Arrive card was dismissed ("Got it", the window closed on it, or the user went where it pointed). */
export function arriveOnboarding(): Promise<OnboardingState> {
  return onboardingRequest(ONBOARDING_ARRIVED_PATH, { method: 'POST' });
}

/** One line of the first run's log: never a secret and never words the user typed. Best effort: a line that
 *  cannot be sent is dropped, and the first run carries on. */
export function logFirstRun(line: FirstRunLogLine): void {
  void fetch(daemonHttpUrl(ONBOARDING_LOG_PATH), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(line),
  }).catch(() => undefined);
}

/** "Meet <name> now?" yes: the companion's first line in its bubble, by the user's name (or that it needs a brain). */
export async function meetCompanion(): Promise<MeetAnswer> {
  const res = await fetch(daemonHttpUrl(ONBOARDING_MEET_PATH), { method: 'POST' });
  if (!res.ok) throw new Error(res.statusText || `meet ${res.status}`);
  return (await res.json()) as MeetAnswer;
}
