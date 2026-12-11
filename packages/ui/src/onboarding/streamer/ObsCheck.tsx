import { useEffect, useState } from 'react';
import { getObsCheck, saveObsConnection, type ObsView } from '../../api/streamerSetup.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { obsCheckLine } from '../../lib/streamerSetup.ts';

/** How often it looks into OBS while the user is adding the Browser Source (read only, until found). */
export const OBS_CHECK_EVERY_MS = 5000;
const INPUT = 'px-3 py-1.5 rounded-md bg-canvas border border-line text-sm focus:outline-none focus:border-accent';

/**
 * What Nakama sees in OBS, by looking only (it never changes anything in OBS): it looks again every few
 * seconds until a Browser Source shows the companion, and then the setup's OBS step ticks itself. OBS's
 * WebSocket port and password sit under it; the password is never shown or sent back.
 */
export function ObsCheck() {
  const [check, setCheck] = useState<ObsView | null>(null);
  const [nonce, setNonce] = useState(0);
  const [port, setPort] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      if (alive) timer = setTimeout(look, OBS_CHECK_EVERY_MS);
    };
    const look = () =>
      void getObsCheck().then((seen) => {
        if (!alive) return;
        setCheck(seen);
        if (seen.state === 'found') void useStreamerSetup.getState().load();
        else again();
      }, again);
    look();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [nonce]);

  const line = obsCheckLine(check);
  const save = () =>
    void saveObsConnection({ ...(port ? { port: Number(port) } : {}), ...(password ? { password } : {}) })
      .then(() => {
        setPassword('');
        setNonce(nonce + 1);
      }, () => undefined);

  return (
    <div className="w-full rounded-xl bg-surface border border-line px-5 py-4 flex flex-col gap-3">
      <p role="status" className="flex items-center gap-2 text-sm">
        <span className={`inline-block w-2.5 h-2.5 rounded-full ${line.ok ? 'bg-ok' : 'bg-attention'}`} aria-hidden="true" />
        <span>{line.text}</span>
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer text-ink-muted">OBS WebSocket settings</summary>
        <div className="mt-3 flex flex-col gap-3">
          <label className="flex items-center justify-between gap-4">
            <span>Server Port</span>
            <input aria-label="Server Port" inputMode="numeric" value={port} placeholder={String(check?.port ?? 4455)} onChange={(e) => setPort(e.target.value)} className={`${INPUT} w-28 font-mono`} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <span>{check?.passwordSet ? 'Server Password (one is saved; type to replace it)' : 'Server Password, if OBS shows one'}</span>
            <input aria-label="Server Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${INPUT} w-48`} autoComplete="new-password" />
          </label>
          <button type="button" onClick={save} className="self-end px-4 py-1.5 rounded-md border border-line hover:bg-surface-raised">
            Save and check again
          </button>
        </div>
      </details>
    </div>
  );
}
