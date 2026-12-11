import { daemonHttpUrl } from '../lib/daemon.ts';
import { MIC_EVENT_ROUTE, type MicEventLine } from '@nakama/contracts/voice';

/** One mic event onto the daemon's session log. Best effort: a lost line never blocks the mic. */
export function postMicEvent(line: MicEventLine, post: typeof fetch = fetch): void {
  void post(daemonHttpUrl(MIC_EVENT_ROUTE), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(line) })
    .catch(() => undefined);
}
