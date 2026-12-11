import {
  FIRST_RUN_EVENTS, FIRST_RUN_LOG_KIND, FIRST_RUN_LOG_REASON_MAX, FIRST_RUN_STEPS,
  type ArrivalBrain, type FirstRunLogLine,
} from '@nakama/contracts/onboarding';

// Control characters, newlines included: a log line stays one line.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

type FirstRunLogParse = { ok: true; line: FirstRunLogLine } | { ok: false; reason: string };

/**
 * One line of the first run's log from the page (`POST /api/onboarding/log`). Untrusted shape: the step and the event
 * must be the contract's, the kind a short token, the reason one line capped; anything else is refused, so nothing the
 * user typed and no unknown field reaches the log.
 */
export function parseFirstRunLog(body: unknown): FirstRunLogParse {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'the log line must be an object' };
  const b = body as Record<string, unknown>;
  for (const key of Object.keys(b)) if (!['step', 'event', 'kind', 'reason'].includes(key)) return { ok: false, reason: `${key} is not a log field` };
  if (!isOneOf(FIRST_RUN_STEPS, b.step)) return { ok: false, reason: 'step must be a first-run step' };
  if (!isOneOf(FIRST_RUN_EVENTS, b.event)) return { ok: false, reason: 'event must be entered, answered, skipped or failed' };
  const line: FirstRunLogLine = { step: b.step, event: b.event };
  if (b.kind !== undefined) {
    if (typeof b.kind !== 'string' || !FIRST_RUN_LOG_KIND.test(b.kind)) return { ok: false, reason: 'kind must be a short lowercase token' };
    line.kind = b.kind;
  }
  if (b.reason !== undefined) {
    if (typeof b.reason !== 'string') return { ok: false, reason: 'reason must be text' };
    const reason = b.reason.replace(CONTROL_CHARS, ' ').trim().slice(0, FIRST_RUN_LOG_REASON_MAX);
    if (reason) line.reason = reason;
  }
  return { ok: true, line };
}

/**
 * The bubble line at the end of the first run (`ONBOARDING_MEET_PATH`): a greeting by the user's name (or a plain
 * "Hi there" with none), then either the waking-up line or, with no brain, that it needs one and where to choose it.
 * Draft words; the final public text is not settled yet.
 */
export function meetLine(userName: string | null | undefined, brain: ArrivalBrain): string {
  const hello = userName ? `Hi ${userName}!` : 'Hi there!';
  if (brain === 'none') return `${hello} I'm here, but I need a brain to talk. You can pick one in Settings, under Brain.`;
  return `${hello} I'm waking up, one moment…`;
}
