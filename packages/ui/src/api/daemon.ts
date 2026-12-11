import { daemonHttpUrl } from '../lib/daemon.ts';

/** Stop the daemon this window talks to (`POST /api/shutdown`, 202 then exit). Settings offers it
 *  only for a daemon the window attached to; one the app spawned is stopped by quitting. */
export async function stopDaemon(): Promise<void> {
  const res = await fetch(daemonHttpUrl('/api/shutdown'), { method: 'POST' });
  if (!res.ok) throw new Error(`shutdown ${res.status}`);
}
