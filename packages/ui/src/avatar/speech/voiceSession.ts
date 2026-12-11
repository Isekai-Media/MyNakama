import { daemonHttpUrl, daemonWsUrl } from '../../lib/daemon.ts';
/** A voice from the Voice Library's catalog. `custom` = one of the user's own profiles, not a stock Pocket voice. */
export interface PocketVoice { id: string; label: string; license?: string; custom?: boolean }
export async function pocketCatalog(signal?: AbortSignal): Promise<{ voices: PocketVoice[]; sourceCommit: string }> {
  const response = await fetch(daemonHttpUrl('/api/voice/catalog'), { signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Voice Library unavailable');
  return body;
}
export class VoiceSession {
  constructor(private readonly onTerminalClose?: (error: Error) => void) {}
  private socket: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private cancelOpen: ((error: Error) => void) | null = null;
  private epoch = 0;
  private next = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>; audio?: (packet: unknown) => void }>();
  async request<T>(method: string, params: object = {}, audio?: (packet: unknown) => void): Promise<T> {
    const epoch = this.epoch;
    await this.open();
    if (epoch !== this.epoch || this.socket?.readyState !== WebSocket.OPEN) throw new Error('Voice session closed');
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => this.terminal(new Error(`${method} timed out`)), 200000);
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer, audio });
      this.socket!.send(JSON.stringify({ ...params, id, method }));
    });
  }
  private open(): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.opening) return this.opening;
    const opening = new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(daemonWsUrl('/api/voice/session'));
      this.socket = socket;
      const timer = setTimeout(() => { const error = new Error('Voice session connection timed out'); reject(error); this.terminal(error); }, 8000);
      this.cancelOpen = error => { clearTimeout(timer); reject(error); };
      socket.onopen = () => { clearTimeout(timer); if (this.socket === socket) { this.cancelOpen = null; resolve(); } };
      socket.onerror = () => { const error = new Error('Voice session unavailable'); reject(error); if (this.socket === socket) this.terminal(error); };
      socket.onclose = () => { clearTimeout(timer); const error = new Error('Voice session closed'); reject(error); if (this.socket === socket) this.terminal(error); };
      socket.onmessage = event => {
        if (this.socket !== socket) return;
        try {
          const message = JSON.parse(event.data);
          const pending = this.pending.get(message.id); if (!pending) return;
          if (message.event === 'audio') pending.audio?.(message.packet);
          else { this.pending.delete(message.id); clearTimeout(pending.timer);
            if (message.error) pending.reject(new Error(message.error)); else pending.resolve(message.result); }
        } catch (error) { this.terminal(error instanceof Error ? error : new Error(String(error))); }
      };
    }).finally(() => { if (this.opening === opening) this.opening = null; });
    this.opening = opening;
    return this.opening;
  }
  close(error = new Error('Voice session cancelled')): void {
    this.epoch++;
    this.cancelOpen?.(error); this.cancelOpen = null; this.opening = null;
    const socket = this.socket; this.socket = null;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear(); socket?.close();
  }
  private terminal(error: Error): void {
    const active = this.socket !== null || this.opening !== null;
    this.close(error);
    if (active) this.onTerminalClose?.(error);
  }
}
export function playbackStep(run: string, step: 'tts.firstPlayback' | 'tts.lineSynthesized' | 'tts.playbackEnd', startEpochMs: number): void {
  void fetch(daemonHttpUrl('/api/voice/timing'), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ run, step, startEpochMs, durationMs: Date.now() - startEpochMs }) }).catch(() => {});
}
