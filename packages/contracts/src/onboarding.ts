/**
 * What the first run asks the user.
 */
export interface FirstMeetingAnswer {
  id: string;
  question: string;
  /** Typed words; empty when the answer was only spoken (loudness only, no recognition). */
  answer: string;
  spoken: boolean;
}

/** The body of `POST /api/onboarding/complete`: the answers, and whether the mic was refused at the egg. */
export interface FirstMeetingBody {
  answers: FirstMeetingAnswer[];
  /** The egg asked for the mic and got none (refused, or no device); absent = not refused. The answers were typed. */
  micRefused?: boolean;
}

/**
 * THE ARRIVE MOMENT (desktop profile only): the last step of a desktop user's first run, after "Say hello".
 * The first run completes, the daemon releases the desktop presenter's `first-run` hold (`./modules.ts`), the
 * companion walks onto the desktop, and the main window shows one card of words until the user dismisses it.
 * A streamer never gets it: their first run ends in the streamer setup, as before.
 *
 * The daemon decides every line of the card from its own state, so the page holds no rule about mics, wake words or
 * CLIs. `GET /api/onboarding` carries it as `arrival`; `POST /api/onboarding/arrived` dismisses it.
 */

/** How the user talks to the companion from now on. `wake` = by its name through the mic; `type` = in the Nakama
 *  window (the mic was refused, or wake mode is off or not in this build). */
const ARRIVAL_TALK = ['wake', 'type'] as const;
export type ArrivalTalk = (typeof ARRIVAL_TALK)[number];

/** The Brain as the card must describe it. `ready` = a CLI answered; `none` = no CLI is installed or chosen, so the
 *  companion lives but cannot talk; `asking` = a CLI is waiting on a question only the user can answer in its own
 *  window (the Brain-question notice owns the words and the buttons; the card only points at it). */
const ARRIVAL_BRAIN = ['ready', 'none', 'asking'] as const;
export type ArrivalBrain = (typeof ARRIVAL_BRAIN)[number];

export interface ArrivalCard {
  /** The companion's name as the user chose it; null = unnamed, and the card says "your companion". */
  companionName: string | null;
  talk: ArrivalTalk;
  /** The words that wake it ("hey Ember"); null whenever `talk` is `type`. */
  wakePhrase: string | null;
  brain: ArrivalBrain;
  /** Whether a tray icon exists to point at; false = the card says closing the window quits. */
  tray: boolean;
}

/** `arrival` on the onboarding state: null = nothing to show (a streamer, a first run not finished, or a card
 *  already dismissed). Absent on an older daemon, which a page reads as null. */
export type ArrivalState = ArrivalCard | null;

/** The route that dismisses the card (the user pressed its one button, or closed the window on it). */
export const ONBOARDING_ARRIVED_PATH = '/api/onboarding/arrived';

/** The card shows once per first run: owed from completion until dismissed, and owed again after a re-run from
 *  Settings completes later than the last dismissal. Pure, so the daemon and a test agree. */
export function arrivalOwed(record: { completedAt?: string; arrivedAt?: string } | undefined, profile: string | null): boolean {
  if (profile !== 'desktop' || !record?.completedAt) return false;
  return !record.arrivedAt || record.arrivedAt < record.completedAt;
}

/** The shell's event that sends the main window to Settings › Brain: the tray's "No brain yet" line, shown only while
 *  `brain` on `GET /api/onboarding` is `none`. The page routes itself on it (no webview navigate, so no reload drops a
 *  live mic). The shell's string is pinned to this one by a test in `src-tauri/src/tray.rs`. */
export const OPEN_BRAIN_SETTINGS_EVENT = 'open-brain-settings';

/**
 * THE FIRST RUN, FINAL ORDER: the steps a new user walks, in order. `streamerSetup`
 * is walked only after a "yes" to the streamer question. The page's flow and the daemon's log both read this one list,
 * so a step the log does not know cannot be logged. The egg and the hatch are not in it.
 */
export const FIRST_RUN_STEPS = ['intro', 'name', 'streamer', 'streamerSetup', 'brain', 'voice', 'companion', 'persona', 'meet'] as const;
export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];

/** What happened on a step: shown, answered (with the kind of answer), skipped, or failed (with its reason). */
export const FIRST_RUN_EVENTS = ['entered', 'answered', 'skipped', 'failed'] as const;
type FirstRunEvent = (typeof FIRST_RUN_EVENTS)[number];

/** `POST` one line of the first run's log: the daemon writes it to its own log, so a problem can be traced with the
 *  user. It never carries a secret or words the user typed: `kind` is a short token Nakama chose (`yes`, `desktop`,
 *  `claude`), and `reason` is one of Nakama's own failure sentences. */
export const ONBOARDING_LOG_PATH = '/api/onboarding/log';
export interface FirstRunLogLine {
  step: FirstRunStep;
  event: FirstRunEvent;
  /** A token of at most 40 lowercase letters, digits and dashes. */
  kind?: string;
  /** At most 200 characters. */
  reason?: string;
}
export const FIRST_RUN_LOG_KIND = /^[a-z0-9-]{1,40}$/;
export const FIRST_RUN_LOG_REASON_MAX = 200;

/**
 * THE END OF THE FIRST RUN ("Meet <name> now?", yes): the companion says one line in its bubble on the desktop,
 * greeting the user by name. With a brain it is the "waking up" line while the persona's CLI starts (its own spoken
 * greeting follows); with none it says plainly that it needs one. The answer names the Brain word it used.
 */
export const ONBOARDING_MEET_PATH = '/api/onboarding/meet';
export interface MeetAnswer {
  brain: ArrivalBrain;
  /** The line shown in the bubble. */
  said: string;
}
