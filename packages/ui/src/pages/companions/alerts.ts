import type { IconName } from '@nakama/kit';
import type { AlertVoiceOverride, ManeuverClip } from '../../api/avatar.ts';

/** Every streamer alert type, and a chat mention. Each fires a real alert through the brain (the companion reacts, and
 *  the templated line is spoken when the studio's "Speak test lines" is on), so one click tests the whole path; params
 *  feed {count} and the intensity. A mention is the companion's silent cut-in (it never speaks a line). */
export const TEST_ALERTS: ReadonlyArray<{ kind: string; label: string; icon: IconName; params?: Record<string, unknown> }> = [
  { kind: 'mention', label: 'Mention', icon: 'eye' },
  { kind: 'follow', label: 'Follow', icon: 'userPlus' },
  { kind: 'sub', label: 'Sub', icon: 'gift' },
  { kind: 'resub', label: 'Resub', icon: 'gift', params: { months: 6 } },
  { kind: 'giftsub', label: 'Gift Sub', icon: 'gift', params: { count: 5 } },
  { kind: 'raid', label: 'Raid', icon: 'users', params: { viewers: 42 } },
  { kind: 'cheer', label: 'Cheer', icon: 'star', params: { bits: 500 } },
  { kind: 'first_chatter', label: 'First chatter', icon: 'sparkle' },
  { kind: 'member', label: 'Member', icon: 'smile' },
  { kind: 'superchat', label: 'Super Chat', icon: 'flag', params: { amount: 20 } },
  { kind: 'host', label: 'Host', icon: 'flag' },
];

/** The viewer name a test alert carries. */
export const TEST_VIEWER = 'TestViewer';

/** The maneuvers the studio tests on command (contract M1), by their button words. */
export const TEST_MANEUVERS: ReadonlyArray<{ clip: ManeuverClip; label: string; icon: IconName }> = [
  { clip: 'fly_roll', label: 'Roll', icon: 'rotate' },
  { clip: 'fly_flip', label: 'Flip', icon: 'refresh' },
];

/** Contract S1: test lines are silent unless the streamer turns them on (this wave tests the body only). */
export const SPEAK_TEST_LINES_DEFAULT = false;

/** What a test press sends with its alert: the test viewer, the params, whether to speak (S1), the auditioned voice. */
export function alertRequest(
  alert: (typeof TEST_ALERTS)[number],
  opts: { speak: boolean; voice?: AlertVoiceOverride },
): { user: string; params?: Record<string, unknown>; speak: boolean; voice?: AlertVoiceOverride } {
  return { user: TEST_VIEWER, ...(alert.params ? { params: alert.params } : {}), speak: opts.speak, ...(opts.voice ? { voice: opts.voice } : {}) };
}
