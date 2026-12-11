import { daemonHttpUrl } from '../lib/daemon.ts';
import { VOICE_INSTALL_ROUTE, type VoiceInstallSnapshot } from '@nakama/contracts/voice';

export type { VoiceInstallSnapshot };

async function installRequest(init?: RequestInit): Promise<VoiceInstallSnapshot> {
  const res = await fetch(daemonHttpUrl(VOICE_INSTALL_ROUTE), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const b = (await res.json()) as { error?: string; message?: string };
      detail = b.message ?? b.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return (await res.json()) as VoiceInstallSnapshot;
}

/** Whether a voice is installed, and the install's step, progress, size and failure sentence. */
export function getVoiceInstall(signal?: AbortSignal): Promise<VoiceInstallSnapshot> {
  return installRequest({ signal });
}

/** Start the install, retry it after a failure (it resumes), or join the one running; answers at once. */
export function startVoiceInstall(): Promise<VoiceInstallSnapshot> {
  return installRequest({ method: 'POST' });
}
