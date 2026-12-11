import {
  DEFAULT_STREAM_FACTS,
  LEGACY_STREAMER_FACTS,
  USER_NAME_MAX_CHARS,
  isStreamDrawIn,
  profileOfFacts,
  type StreamFacts,
} from '@nakama/contracts/settings';
import { normalizeProfile, type NakamaProfile } from './profile.js';
import type { NakamaSettings } from './types.js';

/**
 * Onboarding runs once: a fresh install (no profile chosen, or a first run started) needs it until
 * it completes. A legacy streamer install that never started one is never asked, and a completion is
 * remembered for good. A folder with the desktop profile saved and no completion IS asked: its
 * companion is held off the desktop until a first run completes (profileModules.ts `moduleHolds`),
 * so without the ask it would never appear. Settings can re-run it on request; that is the panel's
 * choice, not a daemon state. (Moved here from `onboarding.ts`, which re-exports it.)
 *
 * This is the ONE test for "first run owed": the facts' migration below and the module holds read it, never a second.
 */
export function onboardingNeeded(settings: Pick<NakamaSettings, 'profile' | 'onboarding'> & Partial<Pick<NakamaSettings, 'streamerSetUp'>>): boolean {
  if (settings.onboarding?.completedAt) return false;
  // A streamer set up before any first run began (an existing install) who goes off air reads `profile: 'desktop'`; that
  // alone never sends them through a first run.
  if (firstRunExempt(settings)) return false;
  return settings.profile === null || settings.profile === 'desktop' || Boolean(settings.onboarding?.startedAt);
}

/**
 * An install that is never sent through the first run by a fact change: a streamer set up before any first run began.
 * A first run that was started and not finished stays owed, and so does a null profile (onboarding has not asked).
 */
export function firstRunExempt(settings: Partial<Pick<NakamaSettings, 'profile' | 'streamerSetUp' | 'onboarding'>>): boolean {
  return settings.streamerSetUp === true && !settings.onboarding?.startedAt && settings.profile !== null;
}

/**
 * THE THREE FACTS on the daemon's side: the migration from `profile`, read on every load and
 * store construction and written at the next save, and the readers the store's writers validate with. The rules
 * about which modules run live in `@nakama/contracts/modules` (`modulesFor`, `companionDrawnAt`), not here.
 *
 * The migration (nothing lost, never a first run for an existing streamer). Fresh against legacy is decided by the ONE
 * test the first run already uses, `onboardingNeeded` (above), never a second one (amendment 1):
 * - first run owed (an empty data folder, which load.ts seeds `profile: null`; `profile: null`; `profile: 'desktop'`
 *   not completed; any first run started and not finished) → not set up, not streaming, and `profile` kept as it is;
 * - `profile: 'streamer'` with no first run owed, and a settings file with no `profile` key (one older than profiles,
 *   an older kind; `normalizeProfile` reads it as streamer) → set up, streaming as before, drawn in the OBS scene;
 * - `profile: 'desktop'` with its first run done → not set up, not streaming.
 * A fact already on disk wins over the migration, key by key. Once no first run is owed, `profile` is re-derived from
 * the facts (a null `profile` stays null), so its readers keep meaning "at a stream or at a desk right now".
 */
type FactKeys = 'profile' | 'onboarding' | 'streamerSetUp' | 'streamingNow' | 'streamDrawIn' | 'userName' | 'defaultPersona';
type NormalizedFacts = StreamFacts & { profile: NakamaProfile | null; userName: string | null; defaultPersona: string | null };

const badSetting = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

/** A persona id's shape (the store's own `PERSONA_ID`): a letter or digit first, so no `__proto__` and no free text. */
const PERSONA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Everything a name may not hold: only letters, marks, digits, spaces, apostrophes, hyphens and dots stay, so a name
 *  that later sits in a persona's brief can carry no tag, fence, bracket or line break. */
const NOT_A_NAME_CHAR = /[^\p{L}\p{M}\p{N} '\-.]/gu;

/** The facts as stored, migrated from `profile` where a fact is absent, with `streamingNow` only when set up. */
export function readStreamFacts(settings: Partial<Pick<NakamaSettings, FactKeys>>): StreamFacts {
  const base = !firstRunOwed(settings) && normalizeProfile(settings.profile) === 'streamer' ? LEGACY_STREAMER_FACTS : DEFAULT_STREAM_FACTS;
  const streamerSetUp = typeof settings.streamerSetUp === 'boolean' ? settings.streamerSetUp : base.streamerSetUp;
  const streamingNow = typeof settings.streamingNow === 'boolean' ? settings.streamingNow : base.streamingNow;
  return {
    streamerSetUp,
    streamingNow: streamerSetUp && streamingNow,
    streamDrawIn: isStreamDrawIn(settings.streamDrawIn) ? settings.streamDrawIn : base.streamDrawIn,
  };
}

/** Whether the first run is owed, by `onboardingNeeded` itself, on the profile as every reader normalizes it. */
export function firstRunOwed(settings: Partial<Pick<NakamaSettings, FactKeys>>): boolean {
  return onboardingNeeded({
    profile: normalizeProfile(settings.profile),
    ...(settings.onboarding ? { onboarding: settings.onboarding } : {}),
    ...(typeof settings.streamerSetUp === 'boolean' ? { streamerSetUp: settings.streamerSetUp } : {}),
  });
}

/** Every fact key in its normal form. `profile` is kept while the first run is owed (and a null one stays null),
 *  else re-derived from the facts. */
export function normalizeFacts(settings: Partial<Pick<NakamaSettings, FactKeys>>): NormalizedFacts {
  const facts = readStreamFacts(settings);
  const profile = normalizeProfile(settings.profile);
  return {
    ...facts,
    profile: profile === null || firstRunOwed(settings) ? profile : profileOfFacts(facts, false),
    userName: normalizeUserName(settings.userName),
    defaultPersona: normalizeDefaultPersona(settings.defaultPersona),
  };
}

/** A stored name, cleaned; anything unreadable is none. */
export function normalizeUserName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = [...raw.normalize('NFC').replace(NOT_A_NAME_CHAR, ' ').replace(/\s+/g, ' ').trim()].slice(0, USER_NAME_MAX_CHARS).join('').trim();
  return name || null;
}
/** The name writer's input: a string (cleaned; empty = none) or null. Anything else is a 400. */
export function readUserName(raw: unknown): string | null {
  if (raw !== null && typeof raw !== 'string') throw badSetting('userName must be a string or null');
  return normalizeUserName(raw);
}

/** A stored default persona; anything not shaped like a persona id is none. */
export function normalizeDefaultPersona(raw: unknown): string | null {
  return typeof raw === 'string' && PERSONA_ID.test(raw) ? raw : null;
}
/** The default persona writer's input: a persona id or null. Anything else is a 400. */
export function readDefaultPersona(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== 'string' || !PERSONA_ID.test(raw)) throw badSetting('defaultPersona must be a persona id or null');
  return raw;
}

/** A facts patch, checked whole: only the three keys, each its own type. Anything else is a 400. */
export function readStreamFactsPatch(raw: unknown): Partial<StreamFacts> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badSetting('the facts patch must be an object');
  const out: Partial<StreamFacts> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'streamerSetUp' || key === 'streamingNow') {
      if (typeof value !== 'boolean') throw badSetting(`${key} must be a boolean`);
      out[key] = value;
    } else if (key === 'streamDrawIn') {
      if (!isStreamDrawIn(value)) throw badSetting('streamDrawIn must be obs-scene or desktop');
      out.streamDrawIn = value;
    } else {
      throw badSetting(`${key} is not one of the three facts`);
    }
  }
  return out;
}

/**
 * The facts after a patch. Streaming now needs the streamer set up: turning streaming on for an install that is not set
 * up (in the same patch or before) is refused with a 409; turning the setup off ends streaming with it.
 */
export function patchStreamFacts(current: StreamFacts, patch: Partial<StreamFacts>): StreamFacts {
  const streamerSetUp = patch.streamerSetUp ?? current.streamerSetUp;
  const wantsStreaming = patch.streamingNow ?? current.streamingNow;
  if (patch.streamingNow === true && !streamerSetUp) {
    throw Object.assign(new Error('streaming now needs the streamer set up first'), { statusCode: 409, code: 'streamer_not_set_up' });
  }
  return { streamerSetUp, streamingNow: streamerSetUp && wantsStreaming, streamDrawIn: patch.streamDrawIn ?? current.streamDrawIn };
}


/**
 * The persona to start with: the stored default while that persona still exists, else the active one (the persona
 * that is on, else the one the session would use), else the first persona created (earliest `createdAt`; list order
 * breaks a tie or a missing time), else none.
 */
export function resolveDefaultPersona(
  stored: string | null | undefined,
  personas: ReadonlyArray<{ id: string; createdAt?: string }>,
  active?: string | null,
): string | null {
  if (stored && personas.some((p) => p.id === stored)) return stored;
  if (active && personas.some((p) => p.id === active)) return active;
  let first: { id: string; createdAt?: string } | undefined;
  for (const persona of personas) {
    if (!first) { first = persona; continue; }
    const a = Date.parse(persona.createdAt ?? '');
    const b = Date.parse(first.createdAt ?? '');
    if (Number.isFinite(a) && (!Number.isFinite(b) || a < b)) first = persona;
  }
  return first?.id ?? null;
}

/**
 * THE ONE NEUTRAL WORDING: how every brief names the user when no name is set. Chosen here and nowhere
 * else; never "the streamer", which is said only of someone set up as a streamer.
 */
export const NEUTRAL_USER_WORDING = 'the person at this computer';

/**
 * The user's line in every persona's brief (personas/claudeMd.ts writes it into each persona's notes, which every CLI
 * of the persona reads). It names the user and says what Nakama's own words mean by "the streamer", so an install that
 * is not set up as a streamer is never called one. The name is the cleaned one (`normalizeUserName`): no tag, fence
 * or line break can ride it into the brief.
 */
export function userBriefLine(settings: Partial<Pick<NakamaSettings, FactKeys>>): string {
  const name = normalizeUserName(settings.userName);
  const who = name ?? NEUTRAL_USER_WORDING;
  const lead = name ? `The person you are with is called ${name}.` : `You have not been told the name of the person you are with: speak to them as "you", speak of them as ${NEUTRAL_USER_WORDING}, and never make a name up.`;
  return readStreamFacts(settings).streamerSetUp
    ? `${lead} They stream, and where Nakama's own words say "the streamer" they mean ${who}.`
    : `${lead} They are not a streamer: where Nakama's own words say "the streamer" they mean ${who}, and you never call them a streamer.`;
}
