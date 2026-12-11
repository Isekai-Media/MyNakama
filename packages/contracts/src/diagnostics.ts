/**
 * The load timeline as the daemon reports it, and the name of the folder its log is kept in.
 */
import type { LoadStepDetail, LoadStepSource } from './avatar.js';

export interface LoadStepView {
  step: string;
  startEpochMs: number;
  durationMs: number;
  detail?: LoadStepDetail;
}
export interface LoadRunView {
  run: string;
  /** The run's first step start. */
  startEpochMs: number;
  /** From the first step's start to the last step's end. */
  totalMs: number;
  /** `cold` when any step of the run says cold, else `warm` when any says warm; null when no step says. */
  cache: 'cold' | 'warm' | null;
  steps: LoadStepView[];
}
export interface LoadTimelineSnapshot {
  v: 1;
  /** Newest run first, per source. */
  sources: Record<LoadStepSource, LoadRunView[]>;
}

/**
 * The daemon log's names (import-free, so the ui can show the folder without pulling in the daemon's runtime):
 * `<dataDir>/logs/daemon-<local day>.log`, then `.1`, `.2` parts when a file reaches its cap. The desktop shell's crash
 * text sits beside them as `daemon-stderr.log` (src-tauri/src/sidecar.rs), which is not a part and is never pruned.
 */
export const LOG_DIR_NAME = 'logs';
