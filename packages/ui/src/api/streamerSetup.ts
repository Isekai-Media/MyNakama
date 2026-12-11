import { daemonHttpUrl } from '../lib/daemon.ts';
import type { ChatStatus, FacecamRectPx, OverlaySize, StreamerSetupStep } from '../lib/streamerSetup.ts';
import type { SourceMarks, StreamerSetupPatch } from '@nakama/contracts/settings';

export type { StreamerSetupPatch };

/** The setup as the daemon keeps it (`GET /api/streamer-setup`). */
export interface StreamerSetupView {
  due: boolean;
  done: StreamerSetupStep[];
  overlayWorld: string | null;
  overlaySize: OverlaySize | null;
  /** The worlds whose stage shadow is switched off (the studio's environment strip). */
  shadowOff: string[];
  /** The face-cam frame on the stage-size canvas, whole pixels; null = the world's default box. */
  facecamRect: FacecamRectPx | null;
  /** The marks on OBS sources, per scene then per source name (the Studio's OBS environment); absent from an older daemon. */
  sourceMarks?: SourceMarks;
  remaining: StreamerSetupStep[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      detail = body.message ?? body.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function getStreamerSetup(signal?: AbortSignal): Promise<StreamerSetupView> {
  return request('/api/streamer-setup', { signal });
}

export function patchStreamerSetup(patch: StreamerSetupPatch): Promise<StreamerSetupView> {
  return request('/api/streamer-setup', json('PUT', patch));
}

/** Chat's live status: connected, or why not. */
export function getChatStatus(since: number, signal?: AbortSignal): Promise<ChatStatus> {
  return request(`/api/streamer-setup/chat?since=${since}`, { signal });
}

/** A harmless reaction on the overlay; `watching` says whether any overlay is open to show it. */
export function testOverlay(): Promise<{ watching: boolean }> {
  return request('/api/streamer-setup/test-overlay', { method: 'POST' });
}

/** The companion reacts to a test chat line (no persona wakes, no tokens spent). */
export function testChat(): Promise<{ watching: boolean }> {
  return request('/api/streamer-setup/test-chat', { method: 'POST' });
}

/** What Nakama sees in OBS (read only), with OBS's WebSocket port and whether a password is saved. */
export type ObsView = { port: number; passwordSet: boolean } & import('../lib/streamerSetup.ts').ObsCheck;

export function getObsCheck(signal?: AbortSignal): Promise<ObsView> {
  return request('/api/streamer-setup/obs', { signal });
}

/** OBS's WebSocket port and password (the password goes to the daemon's secure key store, never back). */
export function saveObsConnection(patch: { port?: number; password?: string; clearPassword?: boolean }): Promise<{ port: number; passwordSet: boolean }> {
  return request('/api/streamer-setup/obs', json('PUT', patch));
}

/** The streamer setup's test session: while a user who is not set up is in the setup from Settings,
 *  the daemon opens the Streamer.bot connection for the test alone. `passed` names what a test saw. */
interface SetupTrialView {
  open: boolean;
  setUp: boolean;
  passed: Array<'chat' | 'obs'>;
}

/** Open the test session (or keep it open: the setup calls this while it is on screen). Set up already: nothing opens. */
export function openSetupTrial(): Promise<SetupTrialView> {
  return request('/api/streamer-setup/trial', { method: 'POST' });
}

/** Finish: the streamer is set up only if a test passed; otherwise this throws the daemon's plain sentence (409). The
 *  test session closes either way. */
export function finishSetupTrial(): Promise<SetupTrialView> {
  return request('/api/streamer-setup/trial/finish', { method: 'POST' });
}

/** Leave without finishing: the test connection closes and nothing is set up. */
export function leaveSetupTrial(): Promise<SetupTrialView> {
  return request('/api/streamer-setup/trial', { method: 'DELETE' });
}
