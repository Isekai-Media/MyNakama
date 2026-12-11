import { useEffect, useRef, useState } from 'react';
import { firstInteractionLine, type LoadStageId, type StageView } from './loadPipeline.ts';

const MARK = 'nakama:studio';
const OPEN = `${MARK}:open`;
const UNLOCKED = `${MARK}:unlocked`;
const MEASURE = `${MARK}:first-interaction`;

/**
 * The studio's first-interaction time, measured ("measured truth, not theatre"). Performance
 * marks at the open, at each stage's real completion and at the unlock (visible in the DevTools Performance panel), and
 * ONE readable console line per open. No URL, path, id or token is logged: stage names and milliseconds only. A stage
 * this engine build does not report gets no time. Returns the open-to-unlock time once unlocked.
 */
export function useLoadTiming(stages: readonly StageView[], unlocked: boolean): number | null {
  const [openAt] = useState(() => {
    if (typeof performance === 'undefined') return 0;
    for (const name of [OPEN, UNLOCKED]) performance.clearMarks(name);
    performance.clearMeasures(MEASURE);
    performance.mark(OPEN);
    return performance.now();
  });
  const times = useRef<Partial<Record<LoadStageId, number>>>({});
  const [firstInteraction, setFirstInteraction] = useState<number | null>(null);

  useEffect(() => {
    for (const s of stages) {
      if (s.status !== 'done' || times.current[s.id] !== undefined) continue;
      times.current[s.id] = performance.now() - openAt;
      performance.mark(`${MARK}:${s.id}`);
    }
  }, [stages, openAt]);

  useEffect(() => {
    if (!unlocked || firstInteraction !== null) return;
    const total = performance.now() - openAt;
    performance.mark(UNLOCKED);
    try {
      performance.measure(MEASURE, OPEN, UNLOCKED);
    } catch {
      /* a cleared mark: the line below still carries the number */
    }
    console.info(firstInteractionLine(total, times.current));
    setFirstInteraction(total);
  }, [unlocked, firstInteraction, openAt]);

  return firstInteraction;
}
