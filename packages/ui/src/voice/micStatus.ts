import { canStartTalk, talkVoiceUnavailable, type TalkSnapshot } from './talkController.ts';
import { daemonHttpUrl } from '../lib/daemon.ts';
import type { VoiceControlSnapshot } from '../api/voiceControl.ts';
import { WAKE_MARKS, type WakeMark } from '../components/conversationLoop.ts';

const HEARTBEAT_MS = 1000;
export const MIC_STALE_MS = 5000;
const MAX_OWNERS = 8, MAX_ISSUED = 64;
interface Channel { onmessage: ((event: MessageEvent) => void) | null; postMessage(data: unknown): void; close(): void }
type Factory = () => Channel;
const channel: Factory = () => new BroadcastChannel(`nakama.mic-status:${daemonHttpUrl('/')}`);
interface Store { getState(): TalkSnapshot; subscribe(cb: () => void): () => void }
type Action = 'start' | 'stop';
interface Actions { start(): Promise<void> | void; stop(): void }
type MicRecovery = 'restart-required';
/** `wake`: wake mode's mark while the mic is on (waiting, heard, listening), for the chat window to draw; absent off. */
interface MicStatus { known: boolean; micOn: boolean; starting: boolean; canStart: boolean; pending: boolean; recovery?: MicRecovery; wake?: WakeMark }
export const UNKNOWN_MIC: MicStatus = { known: false, micOn: false, starting: false, canStart: false, pending: false };
interface StatusMessage { type: 'status'; owner: string; sequence: number; micOn: boolean; starting: boolean; canStart: boolean; ack: string | null; recovery?: MicRecovery; wake?: WakeMark }
function validStatus(raw: unknown): raw is StatusMessage {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as StatusMessage;
  return m.type === 'status' && typeof m.owner === 'string' && m.owner.length > 0 && m.owner.length <= 100 &&
    Number.isSafeInteger(m.sequence) && m.sequence > 0 && typeof m.micOn === 'boolean' &&
    typeof m.starting === 'boolean' && typeof m.canStart === 'boolean' && (m.ack === null || typeof m.ack === 'string' && m.ack.length <= 130) &&
    (m.recovery === undefined || m.recovery === 'restart-required') &&
    (m.wake === undefined || (WAKE_MARKS as readonly unknown[]).includes(m.wake));
}

/** Main-window owner only. Status and explicit requests contain no transcript or persisted flag. */
export function publishMicStatus(store: Store, makeChannel: Factory = channel, actions?: Actions): () => void {
  const bus = makeChannel(), owner = crypto.randomUUID(), issued = new Map<number, number>();
  let sequence = 0, handled = 0, acknowledged = 0, ack: string | null = null, stopped = false, executing = false;
  let admission = '';
  const send = () => {
    if (stopped) return;
    const state = store.getState();
    const nextAdmission = JSON.stringify([state.voice?.mode, state.voice?.changing, state.voice?.error,
      state.gate.personaId, state.gate.known, state.gate.running, state.gate.held, state.activityReady, state.micOn, state.starting,
      !!state.localAudition?.busy, !!state.localAudition?.error]);
    // A fresh-looking request cannot cross Off, Stop, a persona switch or a local audition.
    if (admission !== nextAdmission) { issued.clear(); handled = sequence; admission = nextAdmission; }
    issued.set(++sequence, Date.now());
    if (issued.size > MAX_ISSUED) issued.delete(issued.keys().next().value!);
    bus.postMessage({ type: 'status', owner, sequence, micOn: state.micOn, starting: state.starting,
      canStart: !!actions && canStartTalk(state), ack,
      ...(state.localAudition?.error ? { recovery: 'restart-required' as const } : {}),
      ...(state.micOn && state.view.wake ? { wake: state.view.wake } : {}) } satisfies StatusMessage);
  };
  bus.onmessage = event => {
    const m = event.data;
    if (m?.type === 'read-status') { send(); return; }
    if (!actions || stopped || m?.type !== 'request' || m.owner !== owner ||
      !Number.isSafeInteger(m.sequence) || m.sequence <= handled ||
      m.requestId !== `${owner}:${m.sequence}` || (m.action !== 'start' && m.action !== 'stop')) return;
    const at = issued.get(m.sequence);
    if (at === undefined || Date.now() - at >= MIC_STALE_MS) return;
    // Generation + issued status sequence is the unique request id. Advance before awaiting;
    // the watermark rejects replay even after its bounded freshness record is evicted.
    handled = m.sequence;
    const state = store.getState();
    const allowed = m.action === 'start' ? canStartTalk(state) : state.micOn || state.starting;
    const acknowledge = () => {
      if (m.sequence > acknowledged) { acknowledged = m.sequence; ack = m.requestId; }
      send();
    };
    if (!allowed || (executing && m.action === 'start')) { acknowledge(); return; }
    if (m.action === 'start') executing = true;
    void (async () => {
      try { if (m.action === 'start') await actions.start(); else actions.stop(); }
      catch { /* The controller owns errors and the authoritative mic state. No replay. */ }
      finally { if (m.action === 'start') executing = false; acknowledge(); }
    })();
  };
  const unsubscribe = store.subscribe(send), timer = setInterval(send, HEARTBEAT_MS);
  send();
  return () => { stopped = true; unsubscribe(); clearInterval(timer); bus.close(); };
}

export interface MicPress { nativeWidget: boolean; readOnly: boolean; voice: VoiceControlSnapshot | null }
export interface MicControl { request(action: Action, press: MicPress): boolean; close(): void }
/** Passive reader; request() is called only by the native widget's explicit button handler. */
export function connectMicControl(onChange: (status: MicStatus) => void, makeChannel: Factory = channel): MicControl {
  const bus = makeChannel(), owners = new Map<string, { message: StatusMessage; at: number }>();
  let previous = '', pending: { id: string; at: number } | null = null, closed = false;
  const liveOwners = () => [...owners.values()].filter(entry => Date.now() - entry.at < MIC_STALE_MS);
  const report = () => {
    if (closed) return;
    if (pending && Date.now() - pending.at >= MIC_STALE_MS) pending = null;
    const live = liveOwners(), sole = live.length === 1 ? live[0]!.message : null;
    const status: MicStatus = { known: !!sole, micOn: live.some(entry => entry.message.micOn), starting: sole?.starting ?? false,
      canStart: sole?.canStart ?? false, pending: !!pending,
      ...(sole?.recovery ? { recovery: sole.recovery } : {}), ...(sole?.micOn && sole.wake ? { wake: sole.wake } : {}) };
    const key = JSON.stringify(status);
    if (key !== previous) { previous = key; onChange(status); }
  };
  bus.onmessage = event => {
    const m: unknown = event.data;
    if (closed || !validStatus(m)) return;
    const old = owners.get(m.owner);
    if (old && m.sequence <= old.message.sequence) return;
    if (!old && owners.size >= MAX_OWNERS) {
      for (const [id, entry] of owners) if (Date.now() - entry.at >= MIC_STALE_MS) owners.delete(id);
      if (owners.size >= MAX_OWNERS) return;
    }
    owners.set(m.owner, { message: m, at: Date.now() });
    if (pending?.id === m.ack) pending = null;
    report();
  };
  report(); bus.postMessage({ type: 'read-status' });
  const timer = setInterval(report, HEARTBEAT_MS);
  return {
    request(action, press) {
      report();
      const live = liveOwners(), entry = live.length === 1 ? live[0] : undefined;
      if (closed || !press.nativeWidget || press.readOnly || !entry || (pending && action === 'start')) return false;
      const state = entry.message;
      if (action === 'start' ? !!talkVoiceUnavailable(press.voice) || !state.canStart :
        !press.voice || press.voice.mode === 'off' || !!press.voice.error || (!state.micOn && !state.starting)) return false;
      const requestId = `${state.owner}:${state.sequence}`;
      pending = { id: requestId, at: Date.now() }; report();
      bus.postMessage({ type: 'request', owner: state.owner, sequence: state.sequence, requestId, action });
      return true;
    },
    close() { closed = true; clearInterval(timer); bus.close(); },
  };
}
export function watchMicStatus(onChange: (status: MicStatus) => void, makeChannel: Factory = channel): () => void {
  const reader = connectMicControl(onChange, makeChannel);
  return () => reader.close();
}
