import { useEffect, useState } from 'react';
import { getAgents } from '../../api/agents.ts';
import { costLine } from '../../lib/costLine.ts';

/** Under the five controls (not a sixth): what the companion's thinking cost today, calmly. */
export function CostLine() {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    getAgents(controller.signal).then((a) => setLine(costLine(a.roles)), () => setLine(null));
    return () => controller.abort();
  }, []);
  return line ? <p className="text-caption text-ink-muted">{line}</p> : null;
}
