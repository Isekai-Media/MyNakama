import type { VoiceProvider } from '../avatar/speech/voice.ts';
import type { AvatarCommand } from '../api/avatar.ts';
import type { ListenReady } from '@nakama/contracts/avatar';
import type { MicWhy } from '@nakama/contracts/voice';

/** Why the player left the election, one fixed word the mic logs on `speech.lost`. */
export type SpeechLossWhy = Extract<MicWhy, 'timeout' | 'socket' | 'invalid' | 'playback' | 'audio' | 'suspended' | 'closed'>;

export interface PlayerState { connected: boolean; error: string | null; rendererId?: string; why?: SpeechLossWhy }
interface PlayerDeps {
  voice: VoiceProvider;
  socket: () => WebSocket;
  prepare: (signal: AbortSignal) => Promise<void>;
  onState: (state: PlayerState) => void;
  onActivity?: (event: 'say' | 'silence' | 'disconnected') => void;
}
const RETRY_MS = 5000;
const CONNECT_TIMEOUT_MS = 8000;
const REMEMBERED_SAYS = 64;

/** One persistent, audio-only renderer. Synthesis and PCM playback remain the existing voice provider's. */
export class ListenPlayer {
  private socket: WebSocket | null = null;
  private readonly abort = new AbortController();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private connectTimeout: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private seen = new Set<string>();
  constructor(private readonly deps: PlayerDeps) {}

  async start(): Promise<void> {
    if (this.abort.signal.aborted || this.socket) return;
    try {
      await this.deps.prepare(this.abort.signal);
      if (this.abort.signal.aborted) return;
      const ws = this.deps.socket(); this.socket = ws;
      this.connectTimeout = setTimeout(() => { if (this.socket === ws) this.fail('Voice connection timed out', 'timeout'); }, CONNECT_TIMEOUT_MS);
      ws.onopen = () => { if (this.socket === ws) { clearTimeout(this.connectTimeout); this.deps.onState({ connected: true, error: null }); } };
      ws.onmessage = event => {
        if (this.socket !== ws) return;
        try { this.receive(JSON.parse(event.data), ws); }
        catch { this.fail('Invalid voice command', 'invalid'); }
      };
      ws.onerror = () => { if (this.socket === ws) this.fail('Voice connection unavailable', 'socket'); };
      ws.onclose = () => { if (this.socket === ws) this.fail('Voice connection closed', 'socket'); };
    } catch (error) {
      if (!this.abort.signal.aborted) this.fail(error instanceof Error ? error.message : String(error), 'audio');
    }
  }

  private receive(cmd: AvatarCommand | ListenReady, ws: WebSocket): void {
    if (cmd.cmd === 'listenReady') {
      if (typeof cmd.rendererId === 'string') this.deps.onState({ connected: true, error: null, rendererId: cmd.rendererId });
      return;
    }
    if (cmd.cmd === 'silence') { this.deps.onActivity?.('silence'); this.generation++; this.deps.voice.cancel(); return; }
    if (cmd.cmd === 'say') this.deps.onActivity?.('say');
    if (cmd.cmd !== 'say' || cmd.audioOwner !== true || typeof cmd.text !== 'string' || !cmd.text.trim()) return;
    if (cmd.sayId && this.seen.has(cmd.sayId)) return;
    if (cmd.sayId) {
      this.seen.add(cmd.sayId);
      if (this.seen.size > REMEMBERED_SAYS) this.seen.delete(this.seen.values().next().value!);
    }
    const generation = ++this.generation;
    const current = () => generation === this.generation && this.socket === ws && !this.abort.signal.aborted;
    const send = (message: object) => { if (current() && ws.readyState === 1) ws.send(JSON.stringify({ v: 1, ...message })); };
    void this.deps.voice.speak(cmd.text, cmd, {
      onPhrase: phrase => { if (cmd.sayId) send({ evt: 'sayPhrase', id: cmd.sayId, ...phrase }); },
    }).then(() => { if (cmd.sayId) send({ evt: 'sayDone', id: cmd.sayId }); }, error => {
      if (current()) this.fail(`Voice playback failed: ${error instanceof Error ? error.message : String(error)}`, 'playback');
    });
  }

  /** A suspended/failed player leaves the election; it cannot keep claiming it can hear. */
  fail(error: string, why: SpeechLossWhy): void {
    if (this.abort.signal.aborted) return;
    this.disconnect(); this.deps.onState({ connected: false, error, why });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => { this.retry = undefined; void this.start(); }, RETRY_MS);
  }
  private disconnect(): void {
    this.deps.onActivity?.('disconnected');
    clearTimeout(this.connectTimeout);
    this.generation++; this.deps.voice.cancel();
    const ws = this.socket; this.socket = null;
    if (ws) { ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null; ws.close(); }
  }
  dispose(): void {
    this.abort.abort(); clearTimeout(this.retry); this.disconnect(); this.deps.voice.dispose?.();
    this.deps.onState({ connected: false, error: null, why: 'closed' });
  }
}
