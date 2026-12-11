import { useEffect, useState } from 'react';
import { companionManifestRel } from '../../../lib/species.ts';
import { useSpecies } from '../../../store/species.ts';
import { loadTaskWarnings } from './taskWarningRead.ts';

/** The lines under the installed companion. Nothing when the package has no bad Tasks set. */
export function TaskWarningList({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return <>{lines.map((line) => <p key={line} className="text-caption text-ink-muted">{line}</p>)}</>;
}

/** Settings, under the companion in use. Not the desktop, the presenter, the talk box or the menu. */
export function TaskWarnings() {
  const snapshot = useSpecies((s) => s.snapshot);
  const chosen = snapshot ? snapshot.species.find((c) => c.id === snapshot.chosen) : undefined;
  const rel = companionManifestRel(chosen);
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void loadTaskWarnings(rel, controller.signal).then((next) => {
      if (!controller.signal.aborted) setLines(next);
    });
    return () => controller.abort();
  }, [rel]);
  return <TaskWarningList lines={lines} />;
}
