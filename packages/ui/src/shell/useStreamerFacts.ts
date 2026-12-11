import { streamerFacts, type StreamerFacts } from '../lib/profile.ts';
import { useProfile } from '../store/profile.ts';

/** The two streamer facts for a screen, from the one reading in lib/profile.ts `streamerFacts`. Two
 *  selects of plain booleans, so a render never sees a fresh object it did not ask for. */
export function useStreamerFacts(): StreamerFacts {
  const setUp = useProfile((s) => streamerFacts(s.snapshot).setUp);
  const streamingNow = useProfile((s) => streamerFacts(s.snapshot).streamingNow);
  return { setUp, streamingNow };
}
