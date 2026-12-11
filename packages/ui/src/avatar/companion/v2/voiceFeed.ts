/**
 * The voice into a v2 face, once a frame (port S4): what the stage hands `CompanionEngine.setLoudness`. A live envelope
 * (voiceEnvelope.ts: the conversation agent's Pocket TTS, tapped where its PCM plays) is the loudness as it is, 0..1;
 * the face's own attack and release ease it (the authoring pipeline's `setLoudness` takes TTS loudness the same way). With no audio
 * graph (web speech, a muted preview's visual say) the shared synthetic flap (face/jaw.ts) stands in. Not speaking: 0.
 */
import { JAW_DEFAULTS, syntheticFlap, type VoiceState } from '../../face/jaw.ts';

export class VoiceFeed {
  private phase = 0;
  /** Which source the last level came from (the telemetry's and a test's read). */
  source: 'voice' | 'flap' | 'silent' = 'silent';

  /** The loudness for this frame, 0..1. `flapRate` is the flap's phase rate, radians a second (the v1 jaw's default). */
  level(dt: number, v: VoiceState, flapRate = JAW_DEFAULTS.flapRate): number {
    if (!v.speaking) { this.source = 'silent'; return 0; }
    if (v.live) { this.source = 'voice'; return Math.min(1, Math.max(0, Number.isFinite(v.level) ? v.level : 0)); }
    this.phase += dt * flapRate;
    this.source = 'flap';
    return syntheticFlap(this.phase);
  }
}
