import { daemonHttpUrl } from '../lib/daemon.ts';
import type { LifecycleEntry, PersonaRuntimeState } from './events.ts';

interface LifecycleResponse {
  personaId: string;
  state: PersonaRuntimeState;
  detail?: string;
  pid?: number;
  /** This persona's own CLI's raw output (one process). */
  transcriptPath: string | null;
  /** The whole session in one file: what was heard and said, every reply, the helpers' answers. Absent: an older daemon. */
  sessionTranscriptPath?: string | null;
  entries: LifecycleEntry[];
}

export async function fetchLifecycle(
  id: string,
  signal?: AbortSignal,
): Promise<LifecycleResponse | null> {
  const res = await fetch(
    daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/lifecycle`),
    { signal },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`lifecycle ${res.status}`);
  return (await res.json()) as LifecycleResponse;
}
