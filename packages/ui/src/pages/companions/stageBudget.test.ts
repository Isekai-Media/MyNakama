/** A loading stage that stays silent past its budget fails by name (2026-11-02: the model row spun forever). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The hook-level cases below read the hooks with React's state and effects recorded, not run (the useStudioLock.test.ts way).
const h = vi.hoisted(() => ({ effects: [] as Array<{ fn: () => unknown; deps?: readonly unknown[] }>, seed: [] as unknown[], sets: [] as Array<ReturnType<typeof vi.fn>> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => {
    const set = vi.fn();
    h.sets.push(set);
    return [h.seed.length > 0 ? h.seed.shift() : typeof init === 'function' ? (init as () => unknown)() : init, set];
  },
  useEffect: (fn: () => unknown, deps?: readonly unknown[]) => { h.effects.push({ fn, deps }); },
}));
import { loadPipeline, type PipelineInput } from './loadPipeline.ts';
import { STAGE_SILENCE_BUDGET_MS, budgetLine, freshTally, nextWatch, overBudget, tallyFailure, tallyFor, tallyRetry, triesSaid, watchKey, type RetryTally, type StageWatch } from './stageBudget.ts';
import { useRetryTally, useStageBudget } from './useStageBudget.ts';

const base: PipelineInput = { streamer: true, app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: {} } };
const modelLoading = loadPipeline(base);
const at = (key: string | null, since: number): StageWatch => ({ key, since });

describe('a Retry', () => {
  // After a failure, Retry kept the old clock, so the retried stage (same key)
  // failed again at once and nothing the user could see happened.
  it('starts a new attempt: the retried stage, with the same key, gets its whole budget again', () => {
    const failedAt = STAGE_SILENCE_BUDGET_MS + 2000;
    const retried = nextWatch({ key: 'model|', attempt: 0, since: 1000 }, 'model|', failedAt, 1);
    expect(retried).toEqual({ key: 'model|', attempt: 1, since: failedAt });
    expect(overBudget(modelLoading, retried, failedAt + 1000)).toBe(modelLoading);
    expect(overBudget(modelLoading, retried, failedAt + STAGE_SILENCE_BUDGET_MS + 1).failed?.id).toBe('model');
  });

  it('keeps the clock within one attempt', () => {
    const w = { key: 'model|', attempt: 2, since: 1000 };
    expect(nextWatch(w, 'model|', 5000, 2)).toBe(w);
  });
});

describe('the watch', () => {
  it('follows the stage under way and its progress; nothing to watch once done or failed', () => {
    expect(watchKey(modelLoading)).toBe('model|');
    const progressing = loadPipeline({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'progress', loaded: 1048576, total: 2097152, unit: 'bytes' } } } });
    expect(watchKey(progressing)).toBe('model|1.0 of 2.0 MB');
    expect(watchKey(loadPipeline({ ...base, streamer: false }))).toBeNull();
    expect(watchKey(loadPipeline({ ...base, app: { done: false, error: 'down' } }))).toBeNull();
  });

  it('restarts its clock on any new report, and keeps it while nothing changes', () => {
    expect(nextWatch(at('model|', 1000), 'model|', 5000)).toEqual(at('model|', 1000));
    expect(nextWatch(at('model|', 1000), 'model|1.0 MB', 5000)).toEqual({ ...at('model|1.0 MB', 5000), attempt: 0 });
    expect(nextWatch(at('model|', 1000), null, 5000)).toEqual({ ...at(null, 5000), attempt: 0 });
  });
});

describe('the budget', () => {
  it('a stage silent past the budget fails, named, with the preview to retry', () => {
    const p = overBudget(modelLoading, at('model|', 0), STAGE_SILENCE_BUDGET_MS + 1);
    expect(p.failed?.id).toBe('model');
    expect(p.failed?.status).toBe('failed');
    expect(p.failed?.error).toBe(`did not report in ${STAGE_SILENCE_BUDGET_MS / 1000} s`);
    expect(p.retry).toBe('preview');
    expect(p.done).toBe(false);
  });

  it('the app stage past its budget retries the app', () => {
    const appLoading = loadPipeline({ ...base, app: { done: false, error: null } });
    expect(overBudget(appLoading, at('app|', 0), STAGE_SILENCE_BUDGET_MS + 1).retry).toBe('app');
  });

  it('within the budget, or watching another state than the one shown, nothing changes', () => {
    expect(overBudget(modelLoading, at('model|', 0), STAGE_SILENCE_BUDGET_MS)).toBe(modelLoading);
    expect(overBudget(modelLoading, at('app|', 0), STAGE_SILENCE_BUDGET_MS * 2)).toBe(modelLoading);
  });

  it('the log line names the stage and the budget only', () => {
    expect(budgetLine('model')).toBe(`[load] error studio model did not report in ${STAGE_SILENCE_BUDGET_MS / 1000} s`);
  });
});

describe('the Retry tally (what the overlay may say; review finding 2)', () => {
  it('counts the failures of one stage for one companion, each load attempt once', () => {
    let t = tallyFailure(freshTally('dragon'), 'dragon', 'model', 'prop.glb 404', 0);
    expect(tallyFailure(t, 'dragon', 'model', 'prop.glb 404', 0)).toBe(t); // seen again in the same attempt (a StrictMode re-run)
    t = tallyFailure(tallyRetry(t, 'dragon'), 'dragon', 'model', 'prop.glb 404', 1);
    expect(triesSaid(t, 'model')).toEqual({ tries: 2, same: true });
    expect(t.retrying).toBe(false);
  });

  it('a switch of companion starts afresh, the Retry under way included', () => {
    const t = tallyRetry(tallyFailure(freshTally('dragon'), 'dragon', 'model', 'x', 0), 'dragon');
    expect(tallyFor(t, 'fox')).toEqual(freshTally('fox'));
    expect(tallyFailure(t, 'fox', 'model', 'x', 2)).toEqual({ companion: 'fox', stage: 'model', reasons: ['x'], attempt: 2, retrying: false });
  });

  it('a failure of another stage starts afresh; under two tries nothing is said', () => {
    const t = tallyFailure(tallyRetry(tallyFailure(freshTally('dragon'), 'dragon', 'app', 'a', 0), 'dragon'), 'dragon', 'model', 'b', 1);
    expect(t.reasons).toEqual(['b']);
    expect(triesSaid(t, 'model')).toBeNull();
    expect(triesSaid(t, 'app')).toBeNull();
  });

  it('"the same" only when every try failed for the same reason', () => {
    const t = tallyFailure(tallyFailure(freshTally('d'), 'd', 'model', 'a', 0), 'd', 'model', 'b', 1);
    expect(triesSaid(t, 'model')).toEqual({ tries: 2, same: false });
  });
});

describe('the hooks (review: the old watch and the new attempt)', () => {
  const run = (): void => { for (const e of h.effects) e.fn(); };
  beforeEach(() => { h.effects = []; h.seed = []; h.sets = []; vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("the old attempt's watch, past its budget, does not fail the new attempt on the render before the effect moves it", () => {
    const failedAt = 1000 + STAGE_SILENCE_BUDGET_MS + 5000;
    vi.spyOn(Date, 'now').mockReturnValue(failedAt);
    const oldWatch: StageWatch = { key: 'model|', attempt: 0, since: 1000 };
    h.seed = [oldWatch, failedAt];
    expect(useStageBudget(modelLoading, 0).failed?.id).toBe('model'); // the old attempt fails by the budget
    h.effects = []; h.sets = [];
    h.seed = [oldWatch, failedAt];
    expect(useStageBudget(modelLoading, 1)).toBe(modelLoading); // Retry: the same key, a new attempt, nothing failed yet
    run();
    const update = h.sets[0]!.mock.calls[0]![0] as (prev: StageWatch) => StageWatch;
    expect(update(oldWatch)).toEqual({ key: 'model|', attempt: 1, since: failedAt });
  });

  it('the tally counts a stage turning failed, never an attempt change alone (an app Retry keeps the old error one render)', () => {
    const app = loadPipeline({ ...base, app: { done: false, error: 'could not read the companion' } }).failed!;
    const held: RetryTally = tallyFailure(freshTally('dragon'), 'dragon', 'app', 'could not read the companion', 0);
    h.seed = [held];
    useRetryTally('dragon', app, 0);
    const before = h.effects[0]!.deps;
    h.effects = []; h.seed = [held];
    useRetryTally('dragon', app, 1); // the Retry bumped the attempt; the old error still shows
    expect(h.effects[0]!.deps).toEqual(before); // so React does not re-run the count
    h.effects = []; h.sets = []; h.seed = [held];
    useRetryTally('dragon', null, 1); // the retry runs: no failure
    run();
    expect(h.sets[0]).not.toHaveBeenCalled();
    h.effects = []; h.sets = []; h.seed = [held];
    useRetryTally('dragon', app, 1); // and fails again: now it counts
    run();
    const update = h.sets[0]!.mock.calls[0]![0] as (prev: RetryTally) => RetryTally;
    expect(triesSaid(update(held), 'app')).toEqual({ tries: 2, same: true });
  });

  it("a switch of companion shows the new companion's fresh tally at once", () => {
    h.seed = [tallyFailure(freshTally('dragon'), 'dragon', 'model', 'x', 0)];
    expect(useRetryTally('fox', null, 1).tally).toEqual(freshTally('fox'));
  });
});
