/**
 * The voice's loudness for the mouth (the face work, step 2; a seam the voice side found and parked): one envelope per
 * renderer, tapped where GaplessQueue plays Pocket PCM through `voiceOutput`. Each AudioContext gets one AnalyserNode on a
 * unity input BEFORE the FX and the volume gain, so the mouth follows the dry voice and a quiet alert volume never
 * shrinks it. `sample(dt)` is read once per frame from the renderer's own loop: no timers.
 *
 * web-speech (no Web Audio graph) and the mouth-only fallbacks tap nothing: `live` stays false and the jaw flaps.
 * The floor and ceiling are measured (2026-10-29) on the Pocket and Chatterbox audition WAVs, 512-sample windows:
 * voiced windows sit at −30 to −12 dBFS (p98 −11.6), the gaps between words fall away below −50.
 */
import { buildVoiceFx } from './voiceFx.ts';

interface VoiceSample {
  /** The voice's loudness now, 0 (at or under the floor) to 1 (at the ceiling), smoothed. */
  level: number;
  /** A tapped voice has sounded within the hold: false for web-speech, mouth-only and silence. */
  live: boolean;
}
export const SILENT: Readonly<VoiceSample> = Object.freeze({ level: 0, live: false });

interface EnvelopeTuning {
  /** dBFS that reads as a closed mouth (the gaps between words). */
  floorDb: number;
  /** dBFS that reads as fully open (loud syllables). */
  ceilingDb: number;
  /** The smoother's time constant rising, seconds (fast: the mouth meets the sound). */
  attackSeconds: number;
  /** The smoother's time constant falling, seconds (slower: no chatter, yet shut in a word gap). */
  releaseSeconds: number;
  /** How long after the last audible window the voice still counts as live, seconds. */
  holdSeconds: number;
  /** The analyser's window, samples (512: about 11 ms at 48 kHz). */
  fftSize: number;
}
export const ENVELOPE_DEFAULTS: Readonly<EnvelopeTuning> = Object.freeze({
  floorDb: -50,
  ceilingDb: -12,
  attackSeconds: 0.02,
  releaseSeconds: 0.12,
  holdSeconds: 0.25,
  fftSize: 512,
});

/** Root mean square of a window. */
export function rmsOf(samples: Float32Array): number {
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i]! * samples[i]!;
  return samples.length ? Math.sqrt(s / samples.length) : 0;
}

/** A window's RMS as a level: linear in dB from the floor (0) to the ceiling (1), clamped. */
export function levelFromRms(rms: number, floorDb: number, ceilingDb: number): number {
  if (!(rms > 0)) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - floorDb) / (ceilingDb - floorDb)));
}

/** A one-pole step toward `target` over `dt` seconds: the attack's time constant rising, the release's falling. */
export function smoothToward(prev: number, target: number, dt: number, attackSeconds: number, releaseSeconds: number): number {
  const tau = target > prev ? attackSeconds : releaseSeconds;
  if (!(dt > 0)) return prev;
  if (!(tau > 0)) return target;
  return target + (prev - target) * Math.exp(-dt / tau);
}

/** What the envelope needs of an AudioContext (a fake one in the tests). */
type TapContext = Pick<BaseAudioContext, 'createAnalyser'> & { readonly state?: string };

export class VoiceEnvelope {
  private readonly tuning: EnvelopeTuning;
  private readonly analysers = new Map<TapContext, AnalyserNode>();
  private buf: Float32Array<ArrayBuffer>;
  private clock = 0;
  private heardAt = -Infinity;
  private smoothed = 0;

  constructor(tuning: Partial<EnvelopeTuning> = {}) {
    this.tuning = { ...ENVELOPE_DEFAULTS, ...tuning };
    this.buf = new Float32Array(this.tuning.fftSize);
  }

  /** The analyser for a context: one per context, made on first use. */
  analyserFor(ctx: TapContext): AnalyserNode {
    let a = this.analysers.get(ctx);
    if (!a) {
      a = ctx.createAnalyser();
      a.fftSize = this.tuning.fftSize;
      this.analysers.set(ctx, a);
    }
    return a;
  }

  /** How many contexts are tapped now. */
  get taps(): number { return this.analysers.size; }
  /** The level last sampled (no read). */
  get level(): number { return this.smoothed; }

  /** Once per frame: the loudest tapped context, smoothed by dt. */
  sample(dt: number): VoiceSample {
    const t = this.tuning;
    let target = 0;
    for (const [ctx, a] of this.analysers) {
      if (ctx.state === 'closed') { this.analysers.delete(ctx); continue; }
      if (this.buf.length !== a.fftSize) this.buf = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(this.buf);
      target = Math.max(target, levelFromRms(rmsOf(this.buf), t.floorDb, t.ceilingDb));
    }
    this.clock += Math.max(0, dt);
    if (target > 0) this.heardAt = this.clock;
    this.smoothed = smoothToward(this.smoothed, target, dt, t.attackSeconds, t.releaseSeconds);
    if (this.smoothed < 1e-4 && target === 0) this.smoothed = 0;
    return { level: this.smoothed, live: this.clock - this.heardAt <= t.holdSeconds };
  }
}

/**
 * The voice's output at a wire point: sources connect into the returned unity input, which feeds the FX (when named)
 * then the volume gain to the speakers, and, when an envelope is given, that context's analyser (a dead end: the
 * analyser is pulled without a path to the speakers).
 */
export function voiceOutput(ctx: BaseAudioContext, opts: { volume?: number; fx?: string; envelope?: VoiceEnvelope | null }): AudioNode {
  const input = ctx.createGain();
  input.gain.value = 1;
  const volume = ctx.createGain();
  volume.gain.value = Math.min(1, Math.max(0, opts.volume ?? 1));
  volume.connect(ctx.destination);
  const chain = opts.fx ? buildVoiceFx(ctx, opts.fx) : null;
  if (chain) {
    input.connect(chain.input);
    chain.output.connect(volume);
  } else {
    input.connect(volume);
  }
  if (opts.envelope) input.connect(opts.envelope.analyserFor(ctx));
  return input;
}
