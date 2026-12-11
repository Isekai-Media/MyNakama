/** Tests only: the daemon's `GET /api/profile` answer for a profile, each module on the profiles
 *  `daemon/src/settings/profileModules.ts` registers it for, so a test sets a profile and every `needs:` surface answers as it would live. undefined = the daemon has not answered. */
import type { NakamaProfile, StreamFacts } from '@nakama/contracts/settings';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

const BELONGS: ReadonlyArray<[string, NakamaProfile[]]> = [
  ['streamer-bot', ['streamer']],
  ['chat-watcher', ['streamer']],
  ['alerts', ['streamer']],
  ['obs-overlay', ['streamer']],
  ['desktop-presenter', ['desktop']],
  ['companion-brain', ['streamer', 'desktop']],
  ['choreographer', ['streamer']],
];

export function profileSnapshot(profile: NakamaProfile | null | undefined): ProfileSnapshotV2 | undefined {
  if (profile === undefined) return undefined;
  return {
    profile,
    profiles: ['streamer', 'desktop'],
    modules: BELONGS.map(([id, profiles]) => ({ id, profiles, label: id, state: 'stopped', pending: false })),
  } as unknown as ProfileSnapshotV2;
}

/** Tests only: a daemon that serves the three facts: the profile they mean, plus the facts themselves. */
export function factsSnapshot(facts: Pick<StreamFacts, 'streamerSetUp' | 'streamingNow'>): ProfileSnapshotV2 {
  const full: StreamFacts = { ...facts, streamDrawIn: 'obs-scene' };
  return { ...profileSnapshot(full.streamingNow ? 'streamer' : 'desktop')!, facts: full };
}
