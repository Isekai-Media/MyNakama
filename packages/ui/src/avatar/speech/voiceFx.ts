/**
 * Voice FX — the PRO "voice effects" unlock (s-voice-settings-ui effects subsection), built
 * from the authoring pipeline's voice-effect presets (schema foundry/voicefx/v1). Each preset is a
 * tasteful Web-Audio node chain applied ON TOP of any voice at runtime — AV-SAFE, pure Web
 * Audio, no native binary, no sidecar — so it adds "pro wow" even to the FREE Pocket voice.
 *
 * `buildVoiceFx(ctx, id)` returns `{ input, output }` nodes to splice between a source and the
 * destination: `source → input … output → destination`. Returns null for 'none'/unknown so the
 * caller just connects the source straight through. The FX only runs on Web-Audio providers
 * (local Pocket / cloud PCM); web-speech (OS synth) can't be routed through a graph.
 */

export type VoiceFxId = 'none' | 'radio' | 'megaphone' | 'bighall' | 'intimate' | 'dream' | 'robot' | 'cathedral';

interface VoiceFxPreset {
  id: VoiceFxId;
  label: string;
  mood: string;
}

/** UI metadata (mirrors the authoring pipeline's preset library; 'none' is the off state). */
export const VOICE_FX_PRESETS: VoiceFxPreset[] = [
  { id: 'none', label: 'None', mood: 'clean — the raw voice' },
  { id: 'radio', label: 'Radio / Broadcast', mood: 'announcer, on-mic, news' },
  { id: 'megaphone', label: 'Megaphone / Hype', mood: 'big hype, crowd, caster' },
  { id: 'bighall', label: 'Big Hall / Epic', mood: 'dramatic, cinematic, reveal' },
  { id: 'intimate', label: 'Intimate / Close', mood: 'soft, tender (sad/sorrow)' },
  { id: 'dream', label: 'Dream / Ethereal', mood: 'magical, surprised, joyful' },
  { id: 'robot', label: 'Robot / Retro', mood: 'playful, gremlin, funny' },
  { id: 'cathedral', label: 'Cathedral / Sacred', mood: 'vast, reverent, awe' },
];

const FX_IDS = new Set(VOICE_FX_PRESETS.map((p) => p.id));
export function isVoiceFxId(v: unknown): v is VoiceFxId {
  return typeof v === 'string' && FX_IDS.has(v as VoiceFxId);
}

/** Procedural impulse response (decaying noise) for ConvolverNode reverbs — no asset file. */
function makeImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(seconds * rate));
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}

/** A ConvolverNode on a procedural impulse (no asset file, built instantly). */
function makeConvolver(ctx: BaseAudioContext, seconds: number, decay: number): ConvolverNode {
  const conv = ctx.createConvolver();
  conv.buffer = makeImpulse(ctx, seconds, decay);
  return conv;
}

/** A wet/dry mixer: source → input → (dry + wetChain·wet) → output. `wetChain(input)` returns
 *  the last node of the wet branch; we sum it with the dry path at `output`. */
function wetDry(
  ctx: BaseAudioContext,
  wet: number,
  wetChain: (input: AudioNode) => AudioNode,
): { input: AudioNode; output: AudioNode } {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wetGain = ctx.createGain();
  dry.gain.value = 1 - Math.min(1, wet);
  wetGain.gain.value = Math.min(1, wet);
  input.connect(dry).connect(output);
  wetChain(input).connect(wetGain).connect(output);
  return { input, output };
}

/** Soft-clip curve for a WaveShaper (megaphone grit). */
function softClipCurve(amount = 8): Float32Array<ArrayBuffer> {
  const n = 1024;
  // Allocate from an explicit ArrayBuffer so the type is Float32Array<ArrayBuffer> (TS5.7
  // distinguishes it from ArrayBufferLike) — WaveShaperNode.curve requires the former.
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  return curve;
}

/**
 * Build the Web-Audio FX chain for a preset, or null for 'none'/unknown. Splice between a
 * source and destination. Pure Web Audio — guarded so a missing API never throws.
 */
export function buildVoiceFx(ctx: BaseAudioContext, id: string): { input: AudioNode; output: AudioNode } | null {
  if (!isVoiceFxId(id) || id === 'none') return null;
  try {
    switch (id) {
      case 'radio': {
        const input = ctx.createBiquadFilter();
        input.type = 'highpass';
        input.frequency.value = 300;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 3400;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.ratio.value = 3;
        input.connect(lp).connect(comp);
        return { input, output: comp };
      }
      case 'megaphone': {
        const input = ctx.createBiquadFilter();
        input.type = 'highpass';
        input.frequency.value = 500;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 3800;
        const shaper = ctx.createWaveShaper();
        shaper.curve = softClipCurve(10);
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -20;
        comp.ratio.value = 4;
        input.connect(lp).connect(shaper).connect(comp);
        return { input, output: comp };
      }
      case 'bighall': {
        const conv = makeConvolver(ctx, 2.2, 2.5);
        return wetDry(ctx, 0.3, (input) => {
          input.connect(conv);
          return conv;
        });
      }
      case 'cathedral': {
        // Vast true-convolution reverb + a touch of high-shelf cut (the awe preset).
        const conv = makeConvolver(ctx, 3.5, 2.2);
        const hi = ctx.createBiquadFilter();
        hi.type = 'highshelf';
        hi.frequency.value = 6000;
        hi.gain.value = -2;
        return wetDry(ctx, 0.4, (input) => {
          input.connect(conv).connect(hi);
          return hi;
        });
      }
      case 'intimate': {
        const input = ctx.createBiquadFilter();
        input.type = 'lowshelf';
        input.frequency.value = 120;
        input.gain.value = 3;
        const hi = ctx.createBiquadFilter();
        hi.type = 'highshelf';
        hi.frequency.value = 6000;
        hi.gain.value = -1;
        const conv = makeConvolver(ctx, 0.5, 3);
        const wet = ctx.createGain();
        wet.gain.value = 0.12;
        const output = ctx.createGain();
        input.connect(hi).connect(output); // dry-ish body
        hi.connect(conv).connect(wet).connect(output); // tiny room
        return { input, output };
      }
      case 'dream': {
        // chorus: 3 detuned delay voices + a wet reverb tail.
        const input = ctx.createGain();
        const output = ctx.createGain();
        input.connect(output); // dry
        const conv = makeConvolver(ctx, 1.6, 2);
        const reverbWet = ctx.createGain();
        reverbWet.gain.value = 0.3;
        for (const ms of [18, 27, 36]) {
          const d = ctx.createDelay();
          d.delayTime.value = ms / 1000;
          const lfo = ctx.createOscillator();
          lfo.frequency.value = 0.6;
          const lfoGain = ctx.createGain();
          lfoGain.gain.value = 0.002;
          lfo.connect(lfoGain).connect(d.delayTime);
          lfo.start();
          const g = ctx.createGain();
          g.gain.value = 0.3;
          input.connect(d).connect(g).connect(output);
          g.connect(conv);
        }
        conv.connect(reverbWet).connect(output);
        return { input, output };
      }
      case 'robot': {
        // ring modulation: signal × a ~40Hz oscillator, plus tremolo wobble.
        const input = ctx.createGain();
        const ring = ctx.createGain();
        ring.gain.value = 0; // driven by the oscillator
        const osc = ctx.createOscillator();
        osc.frequency.value = 40;
        osc.connect(ring.gain);
        osc.start();
        const output = ctx.createGain();
        input.connect(ring).connect(output);
        return { input, output };
      }
      default:
        return null;
    }
  } catch {
    return null; // Web-Audio unavailable / API mismatch → no FX, never throw
  }
}
