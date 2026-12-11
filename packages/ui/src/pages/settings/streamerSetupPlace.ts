/**
 * The Streamer tab for a user who is not set up: the tab holds only "Set up streamer
 * mode", which runs the first run's own setup (onboarding/streamer, reused). The setup's test session (the daemon's
 * `setupTrial`) opens the Streamer.bot connection for the test alone; finishing sets the streamer up only on a passing
 * test; leaving closes it. Once set up, the tab is the full streamer settings (the route, StreamerTab).
 */
import type { KnownSnapshot } from '@nakama/contracts/modules';
import { finishSetupTrial, openSetupTrial } from '../../api/streamerSetup.ts';
import { streamerFacts } from '../../lib/profile.ts';

export const STREAMER_TAB_PATH = '/settings/streamer';

/** The Streamer tab with one of its topics open (`?topic=<id>`, as General's `/settings?topic=<id>`); the tab opens
 *  as before when the topic is missing or names none of its topics. */
export const streamerTopicPath = (topic: string): string => `${STREAMER_TAB_PATH}?topic=${encodeURIComponent(topic)}`;

/** The setup's own call that keeps the test session open while it is on screen; well inside the daemon's lease. */
export const TRIAL_KEEPALIVE_MS = 60_000;

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const NOT_REACHED = 'The setup could not start. Check that Nakama is running, then try again.';
const NOT_FINISHED = 'Streamer mode is not set up yet. Try the setup again.';

/** What the Streamer tab shows: the setup for a user not set up, the route (full settings) otherwise, and nothing
 *  decided before the daemon has answered (no setup flashes on a streamer). Every other address is the route. */
export function streamerPlace(pathname: string, snapshot: KnownSnapshot): 'setup' | 'tab' | 'wait' {
  if (pathname.replace(/\/+$/, '') !== STREAMER_TAB_PATH) return 'tab';
  if (snapshot === undefined) return 'wait';
  return streamerFacts(snapshot).setUp ? 'tab' : 'setup';
}

/** Open the test session; a refusal comes back as one plain sentence. */
export async function startTrial(open: typeof openSetupTrial = openSetupTrial): Promise<string | null> {
  try {
    await open();
    return null;
  } catch (err) {
    return message(err, NOT_REACHED);
  }
}

/** The setup was left at its end (or "Finish later"): finish the trial. A pass sets the streamer up and the profile is
 *  read again, so the full Streamer tab shows; a fail is the daemon's plain sentence. */
export async function endTrial(finish: typeof finishSetupTrial = finishSetupTrial, reload: () => Promise<void>): Promise<string | null> {
  try {
    await finish();
  } catch (err) {
    return message(err, NOT_FINISHED);
  }
  await reload().catch(() => undefined);
  return null;
}
