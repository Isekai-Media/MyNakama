import { NAKAMA_PROFILES, type NakamaProfile } from '@nakama/contracts/settings';
export { NAKAMA_PROFILES, type NakamaProfile } from '@nakama/contracts/settings';

/**
 * Which profiles this build offers, answered once, here: `GET /api/profile` serves it as `choices`, and the Settings
 * panel, the first run and the tray read it (no UI flag, no shell twin). `feature/desktop-mode` offers desktop; `main`
 * reaches it only with that branch, on the word. A profile already saved keeps running whatever this says.
 */
export const PROFILE_AVAILABILITY: Readonly<Record<NakamaProfile, boolean>> = { streamer: true, desktop: true };

/** A switch to a profile this build does not offer. */
export function profileNotOfferedError(profile: NakamaProfile): Error {
  return Object.assign(new Error(`the ${profile} profile is not offered yet`), { statusCode: 409, code: 'profile_not_offered' });
}

/** A settings file written before profiles existed keeps everything it runs today. */
export const LEGACY_PROFILE: NakamaProfile = 'streamer';

export function isNakamaProfile(value: unknown): value is NakamaProfile {
  return typeof value === 'string' && (NAKAMA_PROFILES as readonly string[]).includes(value);
}

/**
 * On-disk value → profile. A missing key is a legacy install (streamer); an explicit `null` is a
 * fresh install that onboarding has not asked yet; an unknown value falls back to legacy so an
 * install never loses what it runs.
 */
export function normalizeProfile(raw: unknown): NakamaProfile | null {
  if (raw === null) return null;
  return isNakamaProfile(raw) ? raw : LEGACY_PROFILE;
}

export function invalidProfileError(value: unknown): Error {
  return Object.assign(new Error(`profile must be one of ${NAKAMA_PROFILES.join(', ')} (got ${JSON.stringify(value)})`), {
    statusCode: 400,
  });
}
