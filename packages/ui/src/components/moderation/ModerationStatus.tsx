import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchModerationStatus, type ModerationStatus } from '../../api/moderation.ts';
import { isTauri } from '../../lib/daemon.ts';
import { platformModerationShown } from './moderationGate.ts';
import './moderation.css';

const REFRESH_MS = 5_000;
const STATUS_TIMEOUT_MS = 6_000;
export const ModerationStatusContext = createContext<{ status: ModerationStatus | null; refresh: () => Promise<void> }>({ status: null, refresh: async () => {} });
export const useModerationStatus = () => useContext(ModerationStatusContext);

/** Presentation only: SSR and unavailable shell metadata must leave the feed usable. The moderation gate
 *  (`moderationGate.ts`, off by default) closes it first, so neither the platform actions nor the status poller mount. */
export function isModerationShell(): boolean {
  if (!platformModerationShown() || typeof window === 'undefined') return false;
  try { return isTauri(); } catch { return false; }
}

export function ModerationNotice({ status }: { status: ModerationStatus | null }) {
  return <div className="moderation-notice" role="status">
    {status?.auditDown && <strong role="alert">audit off: bans are not recorded</strong>}
    <span>{status ? `${status.unprovenAttempts} unproven attempts` : 'Reading moderation status…'}</span>
    {status && (!status.enabled || !status.known) && <span>Platform controls unavailable; use the platform links.</span>}
  </div>;
}

function LiveModerationStatus({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ModerationStatus | null>(null);
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (current.current) return;
    const controller = new AbortController(); current.current = controller;
    const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
    try {
      const next = await fetchModerationStatus(controller.signal);
      if (current.current === controller) setStatus(next);
    } catch {
      if (current.current === controller) setStatus(previous => ({
        enabled: false, known: false, available: {}, auditDown: previous?.auditDown ?? false,
        unprovenAttempts: previous?.unprovenAttempts ?? 0,
      }));
    } finally { clearTimeout(timer); if (current.current === controller) current.current = null; }
  }, []);
  useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), REFRESH_MS);
    return () => { clearInterval(interval); const controller = current.current; current.current = null; controller?.abort(); };
  }, [refresh]);
  return <ModerationStatusContext.Provider value={{ status, refresh }}>
    <ModerationNotice status={status} />{children}
  </ModerationStatusContext.Provider>;
}

/** One poller per desk/panel, including empty feeds. Ordinary browser/OBS paths do not subscribe. */
export function ModerationScope({ children }: { children: ReactNode }) {
  return isModerationShell() ? <LiveModerationStatus>{children}</LiveModerationStatus> : <>{children}</>;
}
