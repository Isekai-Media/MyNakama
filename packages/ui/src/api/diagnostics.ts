import { daemonHttpUrl } from '../lib/daemon.ts';
import type { LoadRunView, LoadStepView, LoadTimelineSnapshot } from '@nakama/contracts/diagnostics';

export type { LoadRunView, LoadStepView, LoadTimelineSnapshot };

/**
 * The load timeline: the last runs per source, newest first. Null when this daemon has no timeline (a build
 * from before it), so the readout can say "not reported by this build" instead of failing.
 */
export async function getLoadTimeline(signal?: AbortSignal): Promise<LoadTimelineSnapshot | null> {
  const res = await fetch(daemonHttpUrl('/api/diagnostics/load'), { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(res.statusText || `HTTP ${res.status}`);
  return (await res.json()) as LoadTimelineSnapshot;
}
