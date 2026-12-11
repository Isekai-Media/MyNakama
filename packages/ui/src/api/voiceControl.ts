import { useEffect, useState } from 'react';
import { daemonHttpUrl, daemonWsUrl } from '../lib/daemon.ts';
import { SPOKEN_SOURCES } from '@nakama/contracts/voice';
import { isVoiceLibraryCause, isVoiceMode, SILENT_REPLIES_MAX, SILENT_REPLY_MAX_CHARS, VOICE_CONTROL_ROUTE, VOICE_CONTROL_EVENTS, type VoiceControlSnapshot, type VoiceMode } from '@nakama/contracts/voice';
export type { VoiceControlSnapshot, VoiceMode };
const RETRY_MS = 1500, CONNECT_MS = 8000, CHANGE_MS = 200_000;
export function isControlSnapshot(raw: unknown): raw is VoiceControlSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as VoiceControlSnapshot;
  return isVoiceMode(s.mode) && typeof s.changing === 'boolean' && (s.error === null || typeof s.error === 'string') && typeof s.library === 'boolean' &&
    // The cause rides exactly beside `library: false`, and is one the contract names: the ui never guesses it.
    (s.library ? s.cause === undefined : isVoiceLibraryCause(s.cause)) &&
    Array.isArray(s.replies) && s.replies.length <= SILENT_REPLIES_MAX && s.replies.every(r => r && typeof r.replyId === 'string' &&
      typeof r.personaId === 'string' && SPOKEN_SOURCES.includes(r.source) && Number.isFinite(r.at) && typeof r.text === 'string' && r.text.length <= SILENT_REPLY_MAX_CHARS);
}
export function subscribeVoiceControl(receive: (state: VoiceControlSnapshot | null) => void,
  open = () => new WebSocket(daemonWsUrl(VOICE_CONTROL_EVENTS))): () => void {
  let stopped = false, socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    if (stopped) return;
    const ws = open(); socket = ws;
    const lost = () => {
      if (stopped || socket !== ws) return;
      socket = undefined; clearTimeout(deadline); receive(null); ws.close(); retry = setTimeout(connect, RETRY_MS);
    };
    deadline = setTimeout(lost, CONNECT_MS);
    ws.onmessage = e => {
      if (stopped || socket !== ws) return;
      try { const value: unknown = JSON.parse(e.data); if (!isControlSnapshot(value)) { lost(); return; } clearTimeout(deadline); receive(value); }
      catch { lost(); }
    };
    ws.onclose = lost; ws.onerror = lost;
  };
  connect(); return () => { stopped = true; clearTimeout(retry); clearTimeout(deadline); socket?.close(); };
}
export function useVoiceControl(): VoiceControlSnapshot | null {
  const [state, setState] = useState<VoiceControlSnapshot | null>(null);
  useEffect(() => subscribeVoiceControl(setState), []);
  return state;
}
export async function chooseVoiceMode(mode: VoiceMode): Promise<void> {
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), CHANGE_MS);
  try {
    const result = await fetch(daemonHttpUrl(VOICE_CONTROL_ROUTE), { method: 'PUT', signal: abort.signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
    if (!result.ok) throw new Error('Could not change voice; check its status');
  } finally { clearTimeout(timer); }
}
/** The snapshot read once over HTTP (the daemon reads the Voice Library again on each GET); null when unreachable or not
 *  a snapshot. */
export async function readVoiceControl(signal?: AbortSignal): Promise<VoiceControlSnapshot | null> {
  try {
    const result = await fetch(daemonHttpUrl(VOICE_CONTROL_ROUTE), { signal });
    const body: unknown = result.ok ? await result.json() : null;
    return isControlSnapshot(body) ? body : null;
  } catch { return null; }
}
