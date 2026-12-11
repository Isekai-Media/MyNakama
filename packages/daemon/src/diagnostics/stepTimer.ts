/**
 * Times named steps of one run into the load timeline (LT1): the daemon's own start steps go through it. A step that
 * throws records nothing (it never finished) and the error goes on unchanged.
 */
import type { EvtLoadStep, LoadStepSource } from '../avatar/types.js';

interface StepTimer {
  readonly run: string;
  /** Runs `fn`, then records the step with its start and duration. */
  time<T>(step: string, fn: () => T | Promise<T>): Promise<T>;
  /** Records a step whose start was taken elsewhere (e.g. the process start), ending now. */
  since(step: string, startEpochMs: number): void;
}

export function stepTimer(record: (s: EvtLoadStep) => void, source: LoadStepSource, run: string, now: () => number = Date.now): StepTimer {
  const put = (step: string, startEpochMs: number): void =>
    record({ v: 1, evt: 'loadStep', source, run, step, startEpochMs, durationMs: Math.max(0, now() - startEpochMs) });
  return {
    run,
    async time(step, fn) {
      const start = now();
      const value = await fn();
      put(step, start);
      return value;
    },
    since: put,
  };
}

/** One run id per process start: the source and the start time, base 36 (no path, no persona). */
export const runId = (source: LoadStepSource, startEpochMs: number): string => `${source}-${Math.round(startEpochMs).toString(36)}`;
