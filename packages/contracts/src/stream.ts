/**
 * The streaming platforms the daemon is connected to, and what is wrong with the Streamer.bot link when something is.
 */
const PLATFORMS = ['twitch', 'youtube', 'kick'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type PlatformSession = 'connected' | 'disconnected' | 'unknown';
export interface PlatformsView {
  subscriptionWarning?: string;
  platforms: Record<Platform, PlatformSession>;
  /** False when Streamer.bot could not be asked or did not answer. */
  answered: boolean;
  readAt: number;
}

export type SbProblem =
  | 'unreachable'
  | 'password-needed'
  | 'password-wrong'
  | 'not-streamerbot'
  | 'bad-address'
  | 'connecting'
  | 'unknown';
