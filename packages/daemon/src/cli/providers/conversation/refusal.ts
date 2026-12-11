/**
 * How a conversation session's safety refusal reads on the persona's page, whatever the brain. The first: the
 * session never became usable. The second: it was ended in the middle of a conversation. Callers tell the two
 * apart, and both from any other failure, by these. Moved here unchanged from the Codex adapter's safety rules.
 */
export const SAFETY_REFUSED_AT_START = 'Safety check failed at start:';
export const SAFETY_STOPPED_TURN = 'Safety stop:';

export function safetyRefusal(detail: string | undefined): 'start' | 'turn' | undefined {
  if (detail?.startsWith(SAFETY_REFUSED_AT_START)) return 'start';
  if (detail?.startsWith(SAFETY_STOPPED_TURN)) return 'turn';
  return undefined;
}

/** What a stop for a tool Nakama does not know says after the tool's name: the CLI changed, Nakama did not. */
export const NAKAMA_NEEDS_UPDATE = 'Nakama needs an update for this version of Claude.';

/** What the persona says when its Brain ended the conversation itself (Claude's EndConversation, admitted by
 *  name). It is not a stop: the next thing said starts a fresh conversation. */
export const CONVERSATION_ENDED_LINE = 'I ended that conversation. The next thing you say starts a fresh one.';

/** A name from a CLI's record, safe to show or log: name characters only, bounded. */
export const shownName = (name: unknown): string => String(name ?? '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48) || '(unnamed)';

/** Up to four names, and how many more. */
export const listedNames = (names: readonly unknown[]): string =>
  names.slice(0, 4).map(shownName).join(', ') + (names.length > 4 ? ` and ${names.length - 4} more` : '');

/**
 * A brain's servers turning its requests away, told in plain words instead of a silent wait and a
 * bare 502 about personas. What is proven is Codex's own log line
 * (`codex_core::responses_retry`: "stream disconnected - retrying sampling request (1/5 in 552.9s)... last status:
 * 429 Too Many Requests"); how its screen words the same retry is NOT proven, so the screen is matched loosely: the
 * 429 or "Too Many Requests" anywhere, the log line's own words, and a row that begins "Reconnecting" or "Retrying".
 * A 429 is a rate limit; a retry with no 429 in sight is told as a retry, never claimed to be one.
 */
const THROTTLED = /too many requests|\b(?:status|code|error|http)\W{0,3}429\b|\b429\b\W{0,3}(?:too|error|status)/i;
const RETRYING = /retrying sampling request|stream disconnected|^\s*(?:[•■⚠]\s*)?(?:Reconnecting|Retrying)\b/im;
const RETRY_IN = /\bin\s+(\d+(?:\.\d+)?)\s*s\b/i;

type ServerRefusal = 'throttled' | 'retrying';

/** Is the brain being turned away by its servers, or retrying them? Read from its own words (a screen, an event). */
export function serverRefusal(text: string | undefined): ServerRefusal | undefined {
  if (!text) return undefined;
  if (THROTTLED.test(text)) return 'throttled';
  if (RETRYING.test(text)) return 'retrying';
  return undefined;
}

/** How long the brain says it will wait before its next try, when it says so ("… in 552.9s"). */
export function retryWaitSeconds(text: string | undefined): number | undefined {
  const m = text ? RETRY_IN.exec(text) : null;
  const s = m ? Number(m[1]) : NaN;
  return Number.isFinite(s) && s > 0 ? s : undefined;
}

const waitWords = (seconds: number | undefined): string => {
  if (!seconds) return 'a few minutes';
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
};

/** The named line for a brain its servers turned away (or that is retrying them): nothing was sent, wait, try again. */
export function serverRefusalLine(name: string, kind: ServerRefusal, seconds?: number): string {
  const why = kind === 'throttled'
    ? `${name}'s servers are rate-limiting this account (too many requests), so it could not answer.`
    : `${name} lost its connection to its servers and was retrying, so it could not answer.`;
  return `${why} Nothing you said was sent. Wait ${waitWords(seconds)} and try again.`;
}

/** A start where the brain gave no answer and showed no reason: its own plain line, never the safety line. */
export const noAnswerAtStart = (name: string, seconds: number): string =>
  `${name} gave no answer in ${seconds} s at start and showed no reason, so the conversation was not started. Nothing you said was sent. Try again in a few minutes.`;

/**
 * A brain inside its servers' 429 retry wait in the middle of a turn, as its session read it off its own screen
 * (never its log): which try it showed, of how many, since when, and the plain line a turn that gives up on it says.
 * `gaveUp`: the CLI showed it stopped trying. Whoever waits on the turn outlasts the wait (cliPool's
 * SERVER_RETRY_OUTLAST_MS) instead of giving up at its own reply wait.
 */
export interface ServerWait {
  attempt: number;
  of: number;
  /** When this try was first seen (ms since the epoch). */
  since: number;
  gaveUp?: boolean;
  line: string;
}

/** The plain line for a turn its brain could not answer because its servers kept answering 429 ("Codex is
 *  busy or out of usage, try again"). Never the warm-up's "did not finish". */
export const serverBusyLine = (name: string): string =>
  `${name} is busy or out of usage right now: its servers kept answering 429 Too Many Requests, so it could not answer. Try again in a few minutes.`;

/**
 * The words every "no answer yet" line carries: what a reader matches on (cliPool's POOL_REPLY_TIMEOUT_ERROR, read
 * by the dev events). Why: a real Codex 0.172.0 429
 * paints NOTHING on its screen (measured live: "Working (0s • esc to interrupt)", unchanged for the whole
 * Retry-After, 133 to 581 s), so a turn whose wait runs out cannot tell a busy server from any other silence. It
 * says so plainly and names the likely cause, and never says the warm-up "did not finish".
 */
export const NO_ANSWER_YET = 'has not answered yet; it may be busy on its servers, try again in a few minutes';
/** A turn whose CLI gave no answer in its wait: `name` is the CLI in plain words ("Codex", or "The CLI"). */
export const noAnswerYetLine = (name: string): string => `${name} ${NO_ANSWER_YET}.`;
/** Is this failure the no-answer-yet line? Its caller shows it as it is, with no preamble of its own. */
export const isNoAnswerYetLine = (detail: string | undefined): boolean => !!detail && detail.includes(NO_ANSWER_YET);

const SERVER_BUSY = /^\S+ is busy or out of usage right now: /;
/** Is this failure the server-busy line? Its caller shows it as it is, with no preamble of its own. */
export const isServerBusyLine = (detail: string | undefined): boolean => !!detail && SERVER_BUSY.test(detail);
