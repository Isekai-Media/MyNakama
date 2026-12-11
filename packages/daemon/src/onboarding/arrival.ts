import { arrivalOwed, type ArrivalBrain, type ArrivalState, type ArrivalTalk } from '@nakama/contracts/onboarding';
import type { CompanionCliChoice, CompanionCliStatus, StartQuestion } from '@nakama/contracts/cli';
import { companionRefusal, isFirstRun } from '../cli/companion.js';
import { resolveWakeOn, type WakeSettings } from '@nakama/contracts/settings';
import type { NakamaProfile } from '../settings/profile.js';
import type { OnboardingRecord } from '../settings/onboarding.js';

/**
 * The Arrive card's lines and the Brain word (design § 11, contracts/src/onboarding.ts). The daemon decides every one
 * from its own state, so the page and the tray hold no rule about mics, wake words or CLIs.
 */

/** Wake mode ("hey <name>") is in this build: unless
 *  the mic was refused, the card says the user talks to the companion by its name. */
export const WAKE_MODE_IN_BUILD = true;
/** The role whose CLI is the companion's Brain (the pool's row; the pages' Brain-question notice reads the same). */
const BRAIN_ROLE = 'conversation';

type BrainSettings = { companionCli?: CompanionCliChoice; cliProofs?: Record<string, string> };

/**
 * `asking` = the Brain's CLI shows a question only the user may answer; `none` = no CLI installed, none chosen or
 * proven (the first run's "Continue without a brain"), or the chosen one is gone; else `ready`.
 * `statuses` null = no detector here: the settings alone decide.
 */
export function brainWord(input: { statuses: readonly CompanionCliStatus[] | null; settings: BrainSettings; asking: boolean }): ArrivalBrain {
  if (input.asking) return 'asking';
  if (isFirstRun(input.settings)) return 'none';
  if (input.statuses === null) return 'ready';
  return companionRefusal(input.settings.companionCli, '', input.statuses) ? 'none' : 'ready';
}

interface BrainReaderDeps {
  detector?: { current(): Promise<CompanionCliStatus[]> };
  settings: () => BrainSettings;
  /** The pool's rows (`CliPool.list()`): a Brain row with a question is the Brain asking. */
  rows: () => readonly { role: string; question?: StartQuestion }[];
}

/** One read of the Brain word. Detection is cached by the detector (one version call per CLI, never a prompt). */
export function brainReader(deps: BrainReaderDeps): () => Promise<ArrivalBrain> {
  return async () => {
    let asking = false;
    try {
      asking = deps.rows().some((row) => row.role === BRAIN_ROLE && row.question !== undefined);
    } catch {
      asking = false; // a pool that cannot list (not built yet) never fails the first run's read
    }
    let statuses: readonly CompanionCliStatus[] | null = null;
    try {
      statuses = deps.detector ? await deps.detector.current() : null;
    } catch {
      statuses = null; // an unreadable PATH never fails the read; the settings decide
    }
    return brainWord({ statuses, settings: deps.settings(), asking });
  };
}

/**
 * The word that wakes it, as the card names it (D6): the active companion's own name,
 * bare ("Say \"Tovar\" and it listens"), the one name the page's wake gate answers to. Stored wake words and
 * "agent"/"bot" are ignored. Null = wake is off for this profile (`resolveWakeOn`), or no companion name is known.
 */
export function wakePhrase(wake: WakeSettings | undefined, profile: NakamaProfile | null | undefined, name: string | null | undefined): string | null {
  if (!WAKE_MODE_IN_BUILD || !resolveWakeOn(wake, profile)) return null;
  return name?.trim() || null;
}

/** How the user talks to the companion: by a wake phrase when there is one and the mic was not refused. */
export function talkWord(input: { micRefused: boolean; wakePhrase: string | null }): ArrivalTalk {
  return input.wakePhrase !== null && !input.micRefused ? 'wake' : 'type';
}

/** What the card reads besides the stored first run: the Brain word, a refused mic, and the stored wake settings
 *  (`settings.conversation.wake`; absent = the profile and the defaults decide). */
export interface ArrivalNow { brain: ArrivalBrain; micRefused?: boolean; wake?: WakeSettings; /** The active companion's name: the wake word. */ name?: string | null }

/**
 * The card owed now, or null. The first run never names the companion, so `companionName` is null ("your
 * companion"). `tray` is true: the shell always installs its tray, and the daemon cannot see the rare launch where
 * that failed (closing then quits, as the shell's close handler does). `wakePhrase` is null whenever `talk` is `type`.
 */
export function arrivalCard(settings: { profile?: NakamaProfile | null; onboarding?: OnboardingRecord }, now: ArrivalNow): ArrivalState {
  if (!arrivalOwed(settings.onboarding, settings.profile ?? null)) return null;
  const phrase = wakePhrase(now.wake, settings.profile, now.name);
  const talk = talkWord({ micRefused: now.micRefused === true, wakePhrase: phrase });
  return { companionName: null, talk, wakePhrase: talk === 'wake' ? phrase : null, brain: now.brain, tray: true };
}
