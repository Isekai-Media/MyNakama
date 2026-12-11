import type { NakamaProfile } from '@nakama/contracts/settings';
import type { ProfileChangedEvent } from '@nakama/contracts/events';
import { MODULE_IDS, profileOffered, surfaceShown, type KnownSnapshot, type ModuleId } from '@nakama/contracts/modules';

export type { NakamaProfile, KnownSnapshot };
/** undefined = not read from the daemon yet; null = a fresh install that has not chosen. */
export type KnownProfile = NakamaProfile | null | undefined;

/**
 * Whether desktop mode is offered is the daemon's answer (`GET /api/profile` `choices`), read through the profile
 * store; no flag here and no twin in the shell. A choice the daemon does not offer is shown greyed out as "Coming
 * soon" in Settings, the first run and the tray, and the Desktop tab's settings are locked.
 */
export const COMING_SOON = 'Coming soon';
/** The one line under a locked desktop setting. */
export const DESKTOP_UNLOCK_LINE = 'Unlocks with desktop mode, which is coming soon.';

/** Whether a profile can be picked on this daemon. Nothing can before the daemon has answered; an older daemon (no
 *  `choices`) offers the streamer profile only. */
export function profileAvailable(snapshot: KnownSnapshot, id: NakamaProfile): boolean {
  return profileOffered(snapshot, id);
}

/** The desktop-only settings are locked while the daemon does not offer desktop mode. An install already saved on the
 *  desktop profile is running the desktop window, so its settings are live and stay editable. */
export function desktopSettingsLocked(snapshot: KnownSnapshot): boolean {
  return !profileOffered(snapshot, 'desktop') && snapshot?.profile !== 'desktop';
}

interface ProfileChoice {
  id: NakamaProfile;
  label: string;
  /** One plain sentence: what this profile runs. */
  sentence: string;
}

export const PROFILE_CHOICES: readonly ProfileChoice[] = [
  {
    id: 'streamer',
    label: 'Streamer',
    sentence: 'Your companion joins your stream: it reads chat through Streamer.bot, reacts to alerts and appears in OBS.',
  },
  {
    id: 'desktop',
    label: 'Desktop',
    sentence: 'Your companion lives on your desktop and keeps you company, with nothing for streaming running.',
  },
];

/** The streamer hub (the Streamer page and the Settings Streamer tab): shown while ANY streamer module belongs to the
 *  profile. One list, read by both (ruling, 2026-12-01). */
export const STREAMER_HUB: readonly ModuleId[] = [
  MODULE_IDS.streamerBot,
  MODULE_IDS.chatWatcher,
  MODULE_IDS.alerts,
  MODULE_IDS.obsOverlay,
];

/** The two streamer facts a screen asks: whether the streamer parts exist, and whether the streamer's
 *  connections and the chat helper are on now. */
export interface StreamerFacts {
  /** Streamer is set up: the Streamer section, its nav entry, the Overview's Streamer.bot and OBS tiles and its streamer
   *  card show, and the streaming-now switch is offered. */
  setUp: boolean;
  /** Streaming now: the Streamer.bot and OBS connections and the chat helper run. Never true unless set up. */
  streamingNow: boolean;
}

/**
 * THE one reading of the streamer facts for the whole UI. "Set up" is the same answer the nav, the
 * routes and the Settings tabs give through `STREAMER_HUB` (the contract's `moduleWanted`, which reads the daemon's
 * facts), so a screen and its nav entry never disagree. "Streaming now" is the daemon's `facts.streamingNow`; a daemon
 * older than the facts means it by the streamer profile. Both are false until the daemon has answered.
 */
export function streamerFacts(snapshot: KnownSnapshot): StreamerFacts {
  const setUp = surfaceShown(snapshot, { needs: STREAMER_HUB });
  const now = snapshot?.facts ? snapshot.facts.streamingNow : snapshot?.profile === 'streamer';
  return { setUp, streamingNow: setUp && now };
}

/** The snapshot a `profile.changed` leaves (A2's Q4): the event's profile and facts over the last answer,
 *  so a facts flip lands with no re-read. undefined = nothing to lay it on (not read yet, or a daemon that sends no
 *  facts); the caller then moves the profile alone. */
export function afterProfileChanged(snapshot: KnownSnapshot, event: Pick<ProfileChangedEvent, 'profile'> & { facts?: ProfileChangedEvent['facts'] }): KnownSnapshot {
  if (!snapshot || !event.facts) return undefined;
  return { ...snapshot, profile: event.profile, facts: event.facts };
}
