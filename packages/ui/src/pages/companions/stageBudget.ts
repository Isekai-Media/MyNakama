/**
 * The loading overlay's silence budget (2026-11-02: the model row spun forever when nothing reported). The stage under
 * way must report something, a progress step or its end, within the budget; past it, the stage fails by name with
 * "did not report in N s" and a `[load]` error line, never an endless spinner. Pure: the clock comes in as `now`.
 */
import { retryFor, type LoadStageId, type Pipeline } from './loadPipeline.ts';

/**
 * 60 s of silence. The longest step that reports nothing is the model's parse after its last byte (the 87.6 MB
 * dragon, on a PC already at 70–80% CPU per the budget law), and a slow but healthy load must never be failed. Byte
 * progress arrives about four times a second while fetching, so a stalled fetch is caught well within it. Phase B's
 * load-time numbers tighten it.
 */
export const STAGE_SILENCE_BUDGET_MS = 60_000;
const MS_PER_SECOND = 1000;

/** What the clock watches: the stage under way and its last report, the load attempt (a Retry is a new one), and since
 *  when it has looked like this. */
export interface StageWatch {
  key: string | null;
  attempt?: number;
  since: number;
}

/** The stage under way and its last progress, or null when nothing is loading (done, failed, or every stage complete). */
export function watchKey(p: Pipeline): string | null {
  if (p.done || p.failed) return null;
  const current = p.stages.find((s) => s.status === 'loading');
  return current ? `${current.id}|${current.detail ?? ''}` : null;
}

/** The clock restarts whenever the watched state changes (a new stage, a new progress report) or a Retry starts a new
 *  attempt: a retried stage reports the same key as the one that failed, and must get its whole budget again. */
export function nextWatch(prev: StageWatch, key: string | null, now: number, attempt = 0): StageWatch {
  return prev.key === key && (prev.attempt ?? 0) === attempt ? prev : { key, attempt, since: now };
}

const silence = (budgetMs: number): string => `did not report in ${Math.round(budgetMs / MS_PER_SECOND)} s`;

/** The one log line for a stage past its budget: the stage and the budget only. */
export const budgetLine = (stage: LoadStageId, budgetMs = STAGE_SILENCE_BUDGET_MS): string => `[load] error studio ${stage} ${silence(budgetMs)}`;

/** The pipeline with the stage under way failed when it has been silent past the budget; unchanged otherwise. */
export function overBudget(p: Pipeline, watch: StageWatch, now: number, budgetMs = STAGE_SILENCE_BUDGET_MS): Pipeline {
  const key = watchKey(p);
  if (key === null || key !== watch.key || now - watch.since <= budgetMs) return p;
  const id = key.slice(0, key.indexOf('|')) as LoadStageId;
  const stages = p.stages.map((s) => (s.id === id ? { ...s, status: 'failed' as const, detail: null, fraction: null, error: silence(budgetMs) } : s));
  const failed = stages.find((s) => s.id === id) ?? null;
  return { stages, done: false, failed, retry: retryFor(id) };
}

/**
 * What the overlay may say about Retries (review finding 2): the failures of ONE
 * stage for ONE companion, oldest first, and whether a Retry is under way. A switch of companion or a failure of
 * another stage starts it afresh. It reads the budget's attempt (which only ever counts up) to count each load's
 * failure once, however often it is seen, and never changes it.
 */
export interface RetryTally {
  companion: string | null;
  stage: LoadStageId | null;
  reasons: readonly string[];
  /** The load attempt whose failure was counted last. */
  attempt: number | null;
  retrying: boolean;
}

export const freshTally = (companion: string | null): RetryTally => ({ companion, stage: null, reasons: [], attempt: null, retrying: false });

/** The tally for this companion: the one held, or a fresh one when the companion changed. */
export const tallyFor = (t: RetryTally, companion: string | null): RetryTally => (t.companion === companion ? t : freshTally(companion));

/** A Retry was pressed: a new try of the same stage is under way. */
export const tallyRetry = (t: RetryTally, companion: string | null): RetryTally => ({ ...tallyFor(t, companion), retrying: true });

/** A failure of load `attempt` arrived: the same stage for the same companion adds a try (once per attempt); anything
 *  else starts the tally at this one. */
export function tallyFailure(t: RetryTally, companion: string | null, stage: LoadStageId, reason: string, attempt: number): RetryTally {
  const held = tallyFor(t, companion);
  if (held.stage !== stage) return { companion, stage, reasons: [reason], attempt, retrying: false };
  if (held.attempt === attempt) return held;
  return { ...held, reasons: [...held.reasons, reason], attempt, retrying: false };
}

/** The tries to name under a failure, and whether every one failed for the same reason; null under two tries. */
export function triesSaid(t: RetryTally, stage: LoadStageId): { tries: number; same: boolean } | null {
  if (t.stage !== stage || t.reasons.length < 2) return null;
  return { tries: t.reasons.length, same: t.reasons.every((r) => r === t.reasons[0]) };
}
