import { VoiceEnvelope } from '../avatar/speech/voiceEnvelope.ts';

const RESUME_TIMEOUT_MS = 2500;
/** Probe autoplay without synthesis or sound, before announcing a renderer that can hear. */
export async function prepareAudio(signal: AbortSignal): Promise<void> {
  const context = new AudioContext();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let aborted: () => void = () => {};
  try {
    await Promise.race([
      context.resume(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Audio is suspended; playback needs permission')), RESUME_TIMEOUT_MS);
        aborted = () => reject(new Error('Audio readiness cancelled'));
        if (signal.aborted) aborted(); else signal.addEventListener('abort', aborted, { once: true });
      }),
    ]);
    if (context.state !== 'running') throw new Error('Audio is suspended');
  } finally {
    clearTimeout(timer); signal.removeEventListener('abort', aborted); await context.close();
  }
}

/** Uses the provider's existing envelope seam to observe the actual playback context, without another audio path. */
export class PlaybackReadiness extends VoiceEnvelope {
  private context: AudioContext | null = null;
  constructor(private readonly unavailable: () => void) { super(); }
  private changed = () => { if (this.context?.state === 'suspended') this.unavailable(); };
  override analyserFor(context: Parameters<VoiceEnvelope['analyserFor']>[0]): AnalyserNode {
    if (this.context !== context) {
      this.dispose(); this.context = context as AudioContext;
      this.context.addEventListener('statechange', this.changed);
    }
    return super.analyserFor(context);
  }
  dispose(): void { this.context?.removeEventListener('statechange', this.changed); this.context = null; }
}
