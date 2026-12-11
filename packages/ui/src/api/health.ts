import { daemonHttpUrl } from '../lib/daemon.ts';

export interface DaemonHealth {
  ok: boolean;
  version: string;
  sbConnected: boolean;
  sbState: 'connected' | 'disconnected' | 'reconnecting';
  personas: { total: number; enabled: number; running: number };
}

export async function fetchHealth(signal?: AbortSignal): Promise<DaemonHealth> {
  const res = await fetch(daemonHttpUrl('/api/health'), { signal });
  if (!res.ok) throw new Error(`health ${res.status}`);
  return (await res.json()) as DaemonHealth;
}
