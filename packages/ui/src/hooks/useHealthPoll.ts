import { useEffect } from 'react';
import { fetchHealth } from '../api/health.ts';
import { useConnection } from '../store/connection.ts';

export function useHealthPoll(intervalMs = 3_000): void {
  const setHealth = useConnection((s) => s.setHealth);
  const setError = useConnection((s) => s.setError);
  const setDaemon = useConnection((s) => s.setDaemon);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function tick(): Promise<void> {
      try {
        const h = await fetchHealth(controller.signal);
        if (!cancelled) setHealth(h);
      } catch (err: unknown) {
        if (cancelled || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'unknown error');
      }
    }

    setDaemon('connecting');
    void tick();
    const id = setInterval(() => void tick(), intervalMs);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(id);
    };
  }, [intervalMs, setDaemon, setHealth, setError]);
}
