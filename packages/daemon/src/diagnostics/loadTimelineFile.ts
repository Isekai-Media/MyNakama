/**
 * The load timeline's file sink: the last snapshot under `<dataDir>/diagnostics/load-timeline.json`, so the daemon's
 * and the shell's runs (one per process start) survive restarts and the readout can compare a cold start with a warm
 * one. Saved a moment after the last step, written whole then renamed; read back through `LoadTimeline.restore`,
 * which validates every field again. A missing or broken file is an empty history, never a failed start.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LoadTimelineSnapshot } from './loadTimeline.js';

export const loadTimelinePath = (dataDir: string): string => join(dataDir, 'diagnostics', 'load-timeline.json');
/** Steps arrive in bursts (a page load sends a dozen); one save after the burst settles. */
const SAVE_SETTLE_MS = 1000;

export async function readSavedTimeline(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

export interface TimelineSaver {
  /** Saves once the burst settles. */
  schedule(): void;
  /** Saves now if a save is pending. */
  flush(): Promise<void>;
}

export function timelineSaver(
  path: string,
  snapshot: () => LoadTimelineSnapshot,
  onError: (err: unknown) => void,
  settleMs = SAVE_SETTLE_MS,
): TimelineSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = async (): Promise<void> => {
    timer = null;
    try {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, JSON.stringify(snapshot()), 'utf8');
      await rename(tmp, path);
    } catch (err) {
      onError(err);
    }
  };
  return {
    schedule() {
      if (timer) return;
      timer = setTimeout(() => void save(), settleMs);
      timer.unref?.();
    },
    async flush() {
      if (!timer) return;
      clearTimeout(timer);
      await save();
    },
  };
}
