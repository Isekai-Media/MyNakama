import { useEffect, useState } from 'react';
import type { Pipeline, StageView } from './loadPipeline.ts';
import { budgetLine, freshTally, nextWatch, overBudget, tallyFailure, tallyFor, tallyRetry, watchKey, type RetryTally, type StageWatch } from './stageBudget.ts';

/** How often the overlay looks at the silence clock while a stage is under way. */
const BUDGET_TICK_MS = 1000;

/**
 * The pipeline with the silence budget applied (stageBudget.ts): the clock restarts on every new report and on every new
 * `attempt` (the overlay's Retry), ticks once a second only while a stage is under way, and a stage past the budget fails
 * by name with one `[load]` error line.
 */
export function useStageBudget(pipeline: Pipeline, attempt = 0): Pipeline {
  const key = watchKey(pipeline);
  const [watch, setWatch] = useState<StageWatch>(() => ({ key, attempt, since: Date.now() }));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setWatch((prev) => nextWatch(prev, key, Date.now(), attempt));
    setNow(Date.now());
  }, [key, attempt]);

  useEffect(() => {
    if (key === null) return;
    const timer = setInterval(() => setNow(Date.now()), BUDGET_TICK_MS);
    return () => clearInterval(timer);
  }, [key, attempt]);

  // Until the effect above has seen a new attempt, the old watch must not judge it: the retried stage keeps its key.
  const judged = (watch.attempt ?? 0) === attempt ? overBudget(pipeline, watch, now) : pipeline;
  const late = judged !== pipeline ? judged.failed?.id ?? null : null;
  useEffect(() => {
    if (late) console.error(budgetLine(late));
  }, [late]);
  return judged;
}

/**
 * The Retry tally the overlay speaks from (stageBudget.ts `RetryTally`): scoped to the companion in use and the stage
 * that failed, each load attempt's failure counted once (a StrictMode re-run counts nothing twice). `retried` is called
 * by the overlay's Retry; the budget's own `attempt` is read, never changed.
 */
export function useRetryTally(companion: string | null, failed: StageView | null, attempt: number): { tally: RetryTally; retried: () => void } {
  const [held, setHeld] = useState<RetryTally>(() => freshTally(companion));
  const stage = failed?.id ?? null;
  const reason = failed?.error ?? '';
  // Counted when a stage turns failed, never on an attempt change alone: after an app Retry the old error stays one
  // render longer while the attempt has already moved on, and that is not a second failure.
  useEffect(() => {
    if (stage) setHeld((t) => tallyFailure(t, companion, stage, reason, attempt));
  }, [companion, stage]); // reason and attempt are read here, not watched
  return { tally: tallyFor(held, companion), retried: () => setHeld((t) => tallyRetry(t, companion)) };
}
