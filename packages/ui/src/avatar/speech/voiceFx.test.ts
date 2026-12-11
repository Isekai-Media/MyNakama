import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildVoiceFx, isVoiceFxId, VOICE_FX_PRESETS, type VoiceFxId } from './voiceFx.ts';

/** Minimal fake Web-Audio context — records node creation; `connect` returns its target so the
 *  `a.connect(b).connect(c)` chaining in the builder works. Enough surface for every preset. */
function fakeCtx() {
  const created: string[] = [];
  const nodes: Record<string, unknown>[] = [];
  const param = () => ({ value: 0 });
  const node = (kind: string): Record<string, unknown> => {
    created.push(kind);
    const n: Record<string, unknown> = {
      kind,
      connect: (t: unknown) => t,
      disconnect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
      type: '',
      curve: null as unknown,
      buffer: null as unknown,
      frequency: param(),
      gain: param(),
      threshold: param(),
      ratio: param(),
      delayTime: param(),
      detune: param(),
    };
    nodes.push(n);
    return n;
  };
  return {
    created,
    nodes,
    sampleRate: 48000,
    createGain: () => node('gain'),
    createBiquadFilter: () => node('biquad'),
    createDynamicsCompressor: () => node('compressor'),
    createWaveShaper: () => node('shaper'),
    createConvolver: () => node('convolver'),
    createDelay: () => node('delay'),
    createOscillator: () => node('oscillator'),
    createBuffer: (_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
  } as unknown as BaseAudioContext & { created: string[]; nodes: Record<string, unknown>[] };
}

describe('voiceFx — Web-Audio FX preset chains', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('exposes the preset roster incl. the off state', () => {
    expect(VOICE_FX_PRESETS.map((p) => p.id)).toEqual(['none', 'radio', 'megaphone', 'bighall', 'intimate', 'dream', 'robot', 'cathedral']);
  });

  it('isVoiceFxId guards real ids', () => {
    expect(isVoiceFxId('radio')).toBe(true);
    expect(isVoiceFxId('none')).toBe(true);
    expect(isVoiceFxId('nope')).toBe(false);
    expect(isVoiceFxId(42)).toBe(false);
  });

  it("returns null for 'none' and unknown (caller wires the source straight through)", () => {
    const ctx = fakeCtx();
    expect(buildVoiceFx(ctx, 'none')).toBeNull();
    expect(buildVoiceFx(ctx, 'bogus')).toBeNull();
  });

  it('builds an { input, output } node pair for every real preset', () => {
    for (const id of ['radio', 'megaphone', 'bighall', 'intimate', 'dream', 'robot', 'cathedral'] as VoiceFxId[]) {
      const ctx = fakeCtx();
      const chain = buildVoiceFx(ctx, id);
      expect(chain, id).not.toBeNull();
      expect(chain!.input, id).toBeTruthy();
      expect(chain!.output, id).toBeTruthy();
      expect(ctx.created.length, id).toBeGreaterThan(0); // actually constructed nodes
    }
  });

  it('never throws when the Web-Audio API is unavailable', () => {
    const broken = { sampleRate: 48000, createBiquadFilter: () => { throw new Error('no audio'); } } as unknown as BaseAudioContext;
    expect(() => buildVoiceFx(broken, 'radio')).not.toThrow();
    expect(buildVoiceFx(broken, 'radio')).toBeNull();
  });

  it('reverbs run on the procedural impulse alone: no file is fetched, every convolver has a buffer', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    for (const id of ['bighall', 'intimate', 'dream', 'cathedral'] as VoiceFxId[]) {
      const ctx = fakeCtx();
      expect(buildVoiceFx(ctx, id), id).not.toBeNull();
      const convolvers = ctx.nodes.filter((n) => n.kind === 'convolver');
      expect(convolvers.length, id).toBeGreaterThan(0);
      for (const c of convolvers) expect(c.buffer, id).toBeTruthy();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
