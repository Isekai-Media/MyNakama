import captureWorkletUrl from './captureWorklet.js?url';
import { VoiceSession } from './voiceSession.ts';
import { SpeechSegmenter } from './speechSegmenter.ts';
import { isDevTrace } from '@nakama/contracts/devEvents';
import type { AudioDeviceChoice } from '@nakama/contracts/settings';
import { openMicrophone, readAudioSettings } from '../../voice/audioDevices.ts';
import { followMic } from '../../voice/micFollow.ts';
/** `onFinal`'s `trace` is the dev-event trace the daemon minted for the sentence (dev events on only; absent otherwise). */
/** `onVoice`: the mic heard a thought start (true) or end (false); its final follows an `onVoice(false)`. Optional:
 *  a provider without it leaves the wake loop timing its pause from the final, as before. */
export interface SttCallbacks { onVoice?: (active: boolean) => void; onPartial?: (text: string) => void; onFinal?: (text: string, trace?: string) => void; onStart?: () => void; onError?: (error: string) => void; onEnd?: () => void }
export interface SttProvider { readonly id: string; isAvailable(): boolean; start(cb?: SttCallbacks): void; stop(): void; dispose?(): void }
interface SttConfig { provider?: string; lang?: string; continuous?: boolean; modelId?: string }
function base64(pcm: Float32Array): string {
  const bytes = new Uint8Array(pcm.length * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) view.setFloat32(i * 4, pcm[i]!, true);
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
/** Where the chosen mic comes from; absent, the default mic, exactly as before. */
interface SttDevices { input?: () => Promise<AudioDeviceChoice | null | undefined> }
const CAPTURE: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
/** Only VoicePanel's conversation/listen path constructs this provider; it never selects a CLI. */
export class NemotronSttProvider implements SttProvider {
  readonly id = 'nemotron';
  private current: { stop(): void; dispose(): void } | null = null;
  constructor(private readonly devices: SttDevices = {}) {}
  isAvailable(): boolean { return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined'; }
  start(cb: SttCallbacks = {}): void {
    this.current?.dispose();
    const session = new VoiceSession(error => fail(error));
    let stream: MediaStream | undefined, ctx: AudioContext | undefined, node: AudioWorkletNode | undefined, source: MediaStreamAudioSourceNode | undefined;
    let stopped = false, disposed = false, failed = false, ended = false, thought = crypto.randomUUID(), queued = 0;
    let pending = Promise.resolve();
    const end = () => { if (!ended) { ended = true; cb.onEnd?.(); } };
    // The open mic follows a pulled or switched device (voice/micFollow.ts); a mic that cannot reopen fails the capture.
    const follower = followMic({
      saved: async () => this.devices.input?.(),
      reopen: async (saved) => {
        const next = await openMicrophone(CAPTURE, saved);
        if (stopped || !ctx || !node) { next.getTracks().forEach(track => track.stop()); return; }
        plug(next);
      },
      lost: error => fail(error),
    });
    /** Puts a stream into the graph in place of the last one (the session, segmenter and worklet carry on). */
    const plug = (next: MediaStream) => {
      const old = stream;
      source?.disconnect();
      stream = next; source = ctx!.createMediaStreamSource(next); source.connect(node!);
      old?.getTracks().forEach(track => track.stop());
      follower.watch(next.getAudioTracks?.()[0] ?? next.getTracks()[0]);
    };
    const releaseCapture = () => { follower.stop(); stream?.getTracks().forEach(track => track.stop()); node?.disconnect(); void ctx?.close(); };
    const fail = (error: unknown) => {
      if (disposed || failed) return;
      failed = true;
      stopped = true; releaseCapture(); session.close();
      cb.onError?.(error instanceof Error ? error.message : String(error)); end();
    };
    const segmenter = new SpeechSegmenter((pcm, final) => {
      const streamId = thought;
      if (final) thought = crypto.randomUUID();
      if (++queued > 12) { fail(new Error('Recognition is behind; restart the microphone')); return; }
      pending = pending.then(async () => {
        if (disposed || failed) return;
        const result = await session.request<{ text: string; trace?: unknown }>('transcribe', { pcm: base64(pcm), streamId, final });
        if (disposed || failed) return;
        // A well-formed trace (dev events on) rides along; off, the final is exactly as before.
        if (!final) cb.onPartial?.(result.text);
        else if (isDevTrace(result.trace)) cb.onFinal?.(result.text, result.trace);
        else cb.onFinal?.(result.text);
      }).catch(fail).finally(() => { queued--; });
    }, active => { if (!disposed && !failed) cb.onVoice?.(active); });
    this.current = {
      stop: () => {
        if (stopped) return;
        stopped = true; releaseCapture(); segmenter.finish();
        void pending.finally(() => { session.close(); end(); });
      },
      dispose: () => { disposed = true; stopped = true; releaseCapture(); session.close(); end(); },
    };
    void (async () => {
      try {
        await session.request('warm', { kind: 'nemotron' });
        if (stopped) return;
        const saved = await this.devices.input?.();
        if (stopped) return;
        // The chosen mic by exact id; an unplugged one opens the default and the settings panel says so.
        stream = await openMicrophone(CAPTURE, saved);
        if (stopped) { releaseCapture(); return; }
        ctx = new AudioContext({ sampleRate: 16000 });
        if (ctx.sampleRate !== 16000) throw new Error('This device cannot capture at Nemotron’s 16 kHz rate');
        await ctx.audioWorklet.addModule(captureWorkletUrl);
        if (stopped) return;
        node = new AudioWorkletNode(ctx, 'nakama-voice-capture');
        node.port.onmessage = event => { if (!stopped) segmenter.feed(event.data as Float32Array); };
        const mute = ctx.createGain(); mute.gain.value = 0;
        node.connect(mute).connect(ctx.destination);
        const first = stream; stream = undefined; plug(first);
        await ctx.resume(); if (!stopped) cb.onStart?.();
      } catch (error) { if (!stopped) fail(error); }
    })();
  }
  stop(): void { this.current?.stop(); }
  dispose(): void { this.current?.dispose(); this.current = null; }
}
/** The conversation's mic: the one chosen in the daemon's settings (`audio.input`). */
export function createSttProvider(_cfg?: SttConfig): SttProvider { return new NemotronSttProvider({ input: async () => (await readAudioSettings()).input }); }
