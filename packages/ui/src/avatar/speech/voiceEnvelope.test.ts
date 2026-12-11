import { describe, expect, it } from 'vitest';
import { ENVELOPE_DEFAULTS, VoiceEnvelope, levelFromRms, rmsOf, smoothToward, voiceOutput } from './voiceEnvelope.ts';

/** A fake Web Audio graph: every node records what it connects to; analysers play back a level we set. */
function fakeCtx() {
  const edges: Array<[string, string]> = [];
  const nodes = new Map<string, any>();
  let n = 0;
  const node = (kind: string, extra: Record<string, unknown> = {}) => {
    const id = `${kind}#${++n}`;
    const o: any = { id, kind, connect: (to: any) => { edges.push([id, to.id]); return to; }, disconnect: () => undefined, ...extra };
    nodes.set(id, o);
    return o;
  };
  let amplitude = 0; // the sine amplitude every analyser reads (0: silence)
  const ctx: any = {
    state: 'running',
    sampleRate: 48000,
    destination: node('destination'),
    createGain: () => node('gain', { gain: { value: 1 } }),
    createAnalyser: () => node('analyser', {
      fftSize: 2048,
      getFloatTimeDomainData: (a: Float32Array) => { for (let i = 0; i < a.length; i++) a[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / 48000); },
    }),
  };
  return { ctx, edges, nodes, setAmplitude: (a: number) => { amplitude = a; } };
}
/** The sine amplitude whose RMS is `db` dBFS. */
const ampAt = (db: number) => Math.SQRT2 * 10 ** (db / 20);
const FRAME = 1 / 60;

describe('the level from a window (dB from the floor to the ceiling)', () => {
  it('maps RMS in dB linearly from the floor (0) to the ceiling (1), clamped', () => {
    const { floorDb, ceilingDb } = ENVELOPE_DEFAULTS;
    expect(levelFromRms(10 ** (floorDb / 20), floorDb, ceilingDb)).toBeCloseTo(0, 6);
    expect(levelFromRms(10 ** (ceilingDb / 20), floorDb, ceilingDb)).toBeCloseTo(1, 6);
    expect(levelFromRms(10 ** ((floorDb + ceilingDb) / 40), floorDb, ceilingDb)).toBeCloseTo(0.5, 6);
    expect(levelFromRms(0, floorDb, ceilingDb)).toBe(0);
    expect(levelFromRms(1, floorDb, ceilingDb)).toBe(1);
  });
  it('the measured speech floor and ceiling (Pocket and Chatterbox auditions, 512-sample windows)', () => {
    expect(ENVELOPE_DEFAULTS.floorDb).toBe(-50);
    expect(ENVELOPE_DEFAULTS.ceilingDb).toBe(-12);
    expect(ENVELOPE_DEFAULTS.fftSize).toBe(512);
  });
  it('rmsOf a sine is its amplitude over root two', () => {
    const a = new Float32Array(480);
    for (let i = 0; i < a.length; i++) a[i] = 0.5 * Math.sin((2 * Math.PI * i) / 48);
    expect(rmsOf(a)).toBeCloseTo(0.5 / Math.SQRT2, 3);
  });
});

describe('the smoother (fast attack, slow release)', () => {
  it('rises faster than it falls, by dt, never past its target', () => {
    const up = smoothToward(0, 1, FRAME, 0.02, 0.12);
    const down = 1 - smoothToward(1, 0, FRAME, 0.02, 0.12);
    expect(up).toBeGreaterThan(down);
    expect(up).toBeLessThanOrEqual(1);
    expect(smoothToward(0.4, 0.4, FRAME, 0.02, 0.12)).toBeCloseTo(0.4, 9);
  });
  it('is frame-rate independent: two half steps land where one whole step does', () => {
    const one = smoothToward(0, 1, FRAME, 0.02, 0.12);
    const two = smoothToward(smoothToward(0, 1, FRAME / 2, 0.02, 0.12), 1, FRAME / 2, 0.02, 0.12);
    expect(two).toBeCloseTo(one, 9);
  });
});

describe('VoiceEnvelope', () => {
  it('with nothing tapped (web-speech, mouth-only) it is silent and not live', () => {
    const env = new VoiceEnvelope();
    for (let i = 0; i < 30; i++) expect(env.sample(FRAME)).toEqual({ level: 0, live: false });
  });

  it('follows a tapped voice: up within a few frames, live while it sounds', () => {
    const { ctx, setAmplitude } = fakeCtx();
    const env = new VoiceEnvelope();
    env.analyserFor(ctx);
    setAmplitude(ampAt(-14));
    const first = env.sample(FRAME);
    expect(first.live).toBe(true);
    expect(first.level).toBeGreaterThan(0.3); // the first frame already moves (fast attack)
    let s = first;
    for (let i = 0; i < 6; i++) s = env.sample(FRAME);
    expect(s.level).toBeGreaterThan(0.9);
    expect(s.live).toBe(true);
  });

  it('decays after the voice stops, and is no longer live after its hold', () => {
    const { ctx, setAmplitude } = fakeCtx();
    const env = new VoiceEnvelope();
    env.analyserFor(ctx);
    setAmplitude(ampAt(-14));
    for (let i = 0; i < 20; i++) env.sample(FRAME);
    setAmplitude(0);
    let s = env.sample(FRAME);
    expect(s.level).toBeLessThan(0.9); // it starts falling at once
    for (let t = FRAME; t < 0.5; t += FRAME) s = env.sample(FRAME);
    expect(s.level).toBeLessThan(0.05); // closed well inside half a second
    expect(s.live).toBe(false); // past the hold
  });

  it('stays live through a short word gap (the hold) while the level falls', () => {
    const { ctx, setAmplitude } = fakeCtx();
    const env = new VoiceEnvelope();
    env.analyserFor(ctx);
    setAmplitude(ampAt(-14));
    for (let i = 0; i < 20; i++) env.sample(FRAME);
    setAmplitude(ampAt(-70)); // under the floor: a gap
    let s = env.sample(FRAME);
    for (let i = 0; i < 5; i++) s = env.sample(FRAME);
    expect(s.live).toBe(true);
    expect(s.level).toBeLessThan(0.5);
  });

  it('one analyser per audio context, the loudest wins, a closed context is pruned', () => {
    const a = fakeCtx(), b = fakeCtx();
    const env = new VoiceEnvelope();
    const an = env.analyserFor(a.ctx);
    expect(env.analyserFor(a.ctx)).toBe(an);
    env.analyserFor(b.ctx);
    expect(env.taps).toBe(2);
    expect(an.fftSize).toBe(ENVELOPE_DEFAULTS.fftSize);
    a.setAmplitude(0);
    b.setAmplitude(ampAt(-12));
    let s = env.sample(FRAME);
    for (let i = 0; i < 10; i++) s = env.sample(FRAME);
    expect(s.level).toBeGreaterThan(0.95);
    b.ctx.state = 'closed';
    env.sample(FRAME);
    expect(env.taps).toBe(1);
  });
});

describe('voiceOutput (the tap at the two wire points)', () => {
  it('sources → a unity input → the volume gain → speakers; the analyser hears the input, before the volume', () => {
    const { ctx, edges } = fakeCtx();
    const env = new VoiceEnvelope();
    const input: any = voiceOutput(ctx, { volume: 0.2, envelope: env });
    expect(input.kind).toBe('gain');
    expect(input.gain.value).toBe(1); // unity: a quiet alert volume never shrinks the jaw
    const fromInput = edges.filter(([f]) => f === input.id).map(([, t]) => t);
    expect(fromInput.some((t) => t.startsWith('analyser'))).toBe(true);
    const volume = fromInput.find((t) => t.startsWith('gain'))!;
    expect(volume).toBeDefined();
    expect(edges).toContainEqual([volume, ctx.destination.id]);
    // The analyser is a dead end (no second path to the speakers).
    const analyser = fromInput.find((t) => t.startsWith('analyser'))!;
    expect(edges.filter(([f]) => f === analyser)).toEqual([]);
  });
  it('without an envelope it is the plain volume path (no analyser)', () => {
    const { ctx, edges } = fakeCtx();
    voiceOutput(ctx, { volume: 1 });
    expect(edges.some(([, t]) => t.startsWith('analyser'))).toBe(false);
    expect(edges.some(([, t]) => t === ctx.destination.id)).toBe(true);
  });
  it('clamps the volume to 0..1', () => {
    const { ctx, edges, nodes } = fakeCtx();
    const input: any = voiceOutput(ctx, { volume: 3 });
    const volumeId = edges.find(([f]) => f === input.id)![1];
    expect(nodes.get(volumeId).gain.value).toBe(1);
    const quiet = fakeCtx();
    const q: any = voiceOutput(quiet.ctx, { volume: -1 });
    expect(quiet.nodes.get(quiet.edges.find(([f]) => f === q.id)![1]).gain.value).toBe(0);
  });
});
