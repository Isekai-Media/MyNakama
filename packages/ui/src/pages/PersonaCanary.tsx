import { useEffect, useRef, useState } from 'react';
import type { CanaryStatus } from '@nakama/contracts/cli';
import { daemonHttpUrl } from '../lib/daemon.ts';
import { registerPanelReader } from '../store/panelRecovery.ts';

const STATUS_POLL_MS = 2_000;
const CHECK_LABEL = 'Check installed CLIs';

export async function requestCanary(id: string, method: 'GET' | 'POST', signal?: AbortSignal): Promise<CanaryStatus> {
  const response = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/cli-check`), { method, signal });
  const body = await response.json();
  if (!response.ok) throw Error(body.message ?? 'Could not reach the CLI check.');
  return body as CanaryStatus;
}

/**
 * The one check control. It detects the CLIs installed on this computer and asks the one this
 * persona uses for one short answer; a pass turns replies on. It works whether the persona is on
 * or off, so it is never disabled. `onChecked` fires when a check ends, for a host that lists installs.
 */
export function PersonaCanary({ id, onStatus, onChecked }: { id: string; onStatus?: (status: CanaryStatus) => void; onChecked?: () => void }) {
  const [status, setStatus] = useState<CanaryStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const runFailed = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let revision = 0;
    setStatus(null); setError(''); setBusy(false);
    runFailed.current = false;
    const refresh = async () => {
      const current = ++revision;
      try {
        const next = await requestCanary(id, 'GET', controller.signal);
        if (!controller.signal.aborted && !request.current && current === revision) {
          setStatus(next); if (!runFailed.current) setError(''); onStatus?.(next);
        }
      } catch {
        if (!controller.signal.aborted && !request.current && !runFailed.current && current === revision) setError('CLI check status unavailable. Answering may be paused; reconnect to the daemon.');
      }
    };
    const poll = async () => {
      await refresh();
      if (!controller.signal.aborted) timer = setTimeout(poll, STATUS_POLL_MS);
    };
    const unregister = registerPanelReader(refresh);
    void poll();
    return () => { unregister(); controller.abort(); clearTimeout(timer); request.current?.abort(); request.current = null; };
  }, [id]);

  async function run() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    runFailed.current = false;
    try {
      const result = await requestCanary(id, 'POST', controller.signal);
      if (!controller.signal.aborted) { setStatus(result); onStatus?.(result); }
    } catch (error) {
      if (!controller.signal.aborted) { runFailed.current = true; setError(error instanceof Error ? error.message : 'The check failed.'); }
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
      if (!controller.signal.aborted) onChecked?.();
    }
  }

  const checking = busy || status?.result === 'running';
  const on = !!status && !status.held && !error && !checking;
  return <section aria-label="CLI check" role="status" className={`border ${on ? 'border-ok/40' : 'border-attention/40'} rounded-lg bg-surface p-3 text-sm space-y-2`}>
    <strong>{checking ? 'Checking…' : error || status?.result === 'failed' ? 'Check failed' : status?.held ? 'Replies paused until the check passes' : status ? 'Replies are on' : 'Reading CLI status…'}</strong>
    {status?.brain && <p className="text-xs text-ink-muted">{`Brain: ${status.brain}`}</p>}
    <p>{busy ? 'Detecting installed CLIs, then asking the CLI for one short answer.' : error ? 'The check could not complete. Resolve the error below, then check again.' : status?.detail ?? 'Waiting for the daemon to report whether answering is paused.'}</p>
    {status?.version && <p className="text-xs text-ink-muted">{`Installed version: ${status.version}`}</p>}
    {error && <p role="alert" className="text-action">{error}</p>}
    <button type="button" onClick={() => void run()} aria-busy={checking}
      className="rounded-md px-3 py-1.5 bg-accent text-ink">
      {checking ? 'Checking…' : CHECK_LABEL}
    </button>
    <p className="text-xs text-ink-muted">Finds the CLIs installed on this computer and asks the one this persona uses for one short answer. It works whether the persona is on or off, and a CLI update never pauses replies.</p>
  </section>;
}
