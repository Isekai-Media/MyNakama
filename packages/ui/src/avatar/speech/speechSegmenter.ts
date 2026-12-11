/** 16 kHz capture segmenter: bounded append batches, pre-roll, final flush on silence/stop. `voice` reports a thought
 *  starting (true) and being sealed (false): the wake loop waits for the pause on it. */
export class SpeechSegmenter {
  private pre: number[] = [];
  private pending: number[] = [];
  private active = false;
  private quiet = 0;
  private length = 0;
  constructor(private emit: (pcm: Float32Array, final: boolean) => void, private voice?: (active: boolean) => void) {}
  feed(pcm: Float32Array): void {
    const voiced = Math.sqrt(pcm.reduce((sum, value) => sum + value * value, 0) / Math.max(1, pcm.length)) >= 0.012;
    if (!this.active) {
      if (!voiced) { this.pre.push(...pcm); this.pre = this.pre.slice(-2560); return; }
      this.active = true; this.pending = this.pre; this.pre = []; this.voice?.(true);
    }
    this.pending.push(...pcm); this.length += pcm.length;
    this.quiet = voiced ? 0 : this.quiet + pcm.length;
    if (this.quiet >= 9600 || this.length >= 16000 * 30) this.finish();
    else if (this.pending.length >= 9600) { this.emit(new Float32Array(this.pending), false); this.pending = []; }
  }
  finish(): void {
    const was = this.active;
    if (was) this.emit(new Float32Array(this.pending), true); // Empty final seals the accepted stream too.
    this.pending = []; this.pre = []; this.active = false; this.quiet = 0; this.length = 0;
    if (was) this.voice?.(false);
  }
}
