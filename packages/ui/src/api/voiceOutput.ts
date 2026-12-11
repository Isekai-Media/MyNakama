import { useEffect, useState } from 'react';
import { daemonHttpUrl, daemonWsUrl } from '../lib/daemon.ts';
import { isVoiceOutput, VOICE_OUTPUT_EVENTS, VOICE_OUTPUT_ROUTE, type VoiceOutput, type VoiceOutputSnapshot } from '@nakama/contracts/voice';
export { VOICE_OUTPUT_HELP, VOICE_OUTPUTS } from '@nakama/contracts/voice';
export type { VoiceOutput, VoiceOutputSnapshot };
const RETRY_MS = 1500;
const DEADLINE_MS = 8000;

export function isOutputSnapshot(raw: unknown): raw is VoiceOutputSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as VoiceOutputSnapshot;
  const recipient = (c: unknown) => !!c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string' && typeof (c as { source?: unknown }).source === 'string';
  return isVoiceOutput(s.choice) && typeof s.fallback === 'boolean' && (s.owner === null || recipient(s.owner)) && Array.isArray(s.recipients) && s.recipients.length <= 256 && s.recipients.every(recipient);
}

/** Initial snapshot and every subsequent change arrive in order on this one stream. No polling or optimistic state. */
export function subscribeVoiceOutput(receive: (state: VoiceOutputSnapshot | null) => void,
  open = () => new WebSocket(daemonWsUrl(VOICE_OUTPUT_EVENTS))): () => void {
  let stopped = false, socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    if (stopped) return;
    const ws = open(); socket = ws;
    const lost = () => {
      if (stopped || socket !== ws) return;
      socket = undefined; clearTimeout(deadline); receive(null);
      ws.close(); retry = setTimeout(connect, RETRY_MS);
    };
    deadline = setTimeout(lost, DEADLINE_MS);
    ws.onmessage = e => {
      if (stopped || socket !== ws) return;
      try {
        const state: unknown = JSON.parse(e.data);
        if (!isOutputSnapshot(state)) { lost(); return; }
        clearTimeout(deadline); receive(state);
      } catch { lost(); }
    };
    ws.onclose = lost; ws.onerror = lost;
  };
  connect();
  return () => { stopped = true; clearTimeout(retry); clearTimeout(deadline); socket?.close(); };
}

export function useVoiceOutput(): VoiceOutputSnapshot | null {
  const [state, setState] = useState<VoiceOutputSnapshot | null>(null);
  useEffect(() => subscribeVoiceOutput(setState), []);
  return state;
}

export async function chooseVoiceOutput(choice: VoiceOutput): Promise<void> {
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), DEADLINE_MS);
  try {
    const result = await fetch(daemonHttpUrl(VOICE_OUTPUT_ROUTE), { method: 'PUT', signal: abort.signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice }) });
    if (!result.ok) throw new Error('Could not save voice output');
  } finally { clearTimeout(timer); }
}
