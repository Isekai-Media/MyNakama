/**
 * Gapless audio queue (s-tts-architecture P2) — plays a STREAM of PCM chunks back-to-back with no
 * gaps/clicks, so a multi-chunk utterance sounds like one continuous line while later chunks are
 * still being synthesized. Each chunk is scheduled to start exactly when the previous one ends
 * (`AudioBufferSourceNode.start(when)`); if synthesis falls behind playback it starts at `now`
 * (a tiny seam, not a stall). Drives `onStart` (first chunk scheduled) and `onEnd` (last chunk
 * finished AND no more coming). Cancellable mid-stream (barge-in/preemption) — stops all sources
 * and fires `onEnd` once. Pure Web-Audio; the synth source (Pocket worker / sidecar) is upstream.
 */
import { voiceOutput, type VoiceEnvelope } from './voiceEnvelope.ts';

interface GaplessCallbacks {
  /** First chunk has been scheduled (≈ audio is starting) — open the mouth + reveal the caption. */
  onStart?: () => void;
  /** All audio finished, or the queue was cancelled — close the mouth. Fires exactly once. */
  onEnd?: () => void;
}

export class GaplessQueue {
  private nextStartAt = 0;
  private readonly live = new Set<AudioBufferSourceNode>();
  private started = false;
  private finished = false; // no more chunks will be pushed
  private ended = false; // onEnd already fired
  private readonly fxOut: AudioNode;

  constructor(
    private readonly ctx: AudioContext,
    private readonly cbs: GaplessCallbacks,
    private readonly rate = 1,
    fx?: string,
    volume = 1,
    /** The renderer's voice envelope (voiceEnvelope.ts): the jaw hears the dry voice before the FX and the volume. */
    envelope: VoiceEnvelope | null = null,
  ) {
    // chunks → unity input (→ the envelope's analyser) → [fx chain?] → master gain (volume) → speakers.
    this.fxOut = voiceOutput(ctx, { volume, fx, envelope });
  }

  /** Append a PCM chunk to the end of the schedule. Safe to call while earlier chunks play. */
  push(pcm: Float32Array, sampleRate: number): void {
    if (this.ended || this.finished) return;
    if (!pcm.length) return;
    const rate = Math.min(2, Math.max(0.5, this.rate || 1));
    const buf = this.ctx.createBuffer(1, pcm.length, sampleRate);
    buf.getChannelData(0).set(pcm); // copy in (avoids copyToChannel buffer-type strictness)
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(this.fxOut);

    const now = this.ctx.currentTime;
    const startAt = Math.max(now, this.nextStartAt);
    src.start(startAt);
    if (!this.started) {
      this.started = true;
      this.cbs.onStart?.(); // ≈ audio is about to play → mouth + caption
    }
    this.nextStartAt = startAt + buf.duration / rate;
    this.live.add(src);
    src.onended = () => {
      this.live.delete(src);
      this.maybeEnd();
    };
  }

  /** No more chunks are coming. onEnd fires once the last scheduled chunk finishes playing. */
  finish(): void {
    this.finished = true;
    // Nothing ever started (empty stream) → end immediately so the caller's promise resolves.
    if (!this.started) this.fireEnd();
    else this.maybeEnd();
  }

  private maybeEnd(): void {
    if (this.finished && this.live.size === 0) this.fireEnd();
  }

  /** Stop everything now (barge-in / preemption) and end. */
  cancel(): void {
    for (const src of this.live) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    this.live.clear();
    this.finished = true;
    this.fireEnd();
  }

  private fireEnd(): void {
    if (this.ended) return;
    this.ended = true;
    this.cbs.onEnd?.();
  }
}
