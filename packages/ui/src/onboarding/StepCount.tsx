import { progressOf } from './flow.ts';

/** "1 of 7" under the asking steps (nothing under a step that is not counted). */
export function StepCount({ step }: { step: string }) {
  const progress = progressOf(step);
  if (!progress) return null;
  return <p className="mt-4 text-caption text-ink-muted">{`${progress.index} of ${progress.total}`}</p>;
}
