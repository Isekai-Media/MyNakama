import { describe, expect, it, vi } from 'vitest';
// The daemon's address is set at app boot; here a fake one, and `fetch` is faked wherever the settings are read.
vi.mock('../../lib/daemon.ts', async (original) => ({ ...(await original<typeof import('../../lib/daemon.ts')>()), daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));
import { PocketVoiceProvider, createVoiceProvider, packetPcm, pocketVoiceId } from './voice.ts';
import { VoiceSession } from './voiceSession.ts';
vi.mock('./voiceSession.ts', async (original) => ({ ...(await original<typeof import('./voiceSession.ts')>()), playbackStep: () => {} }));
vi.mock('./gaplessQueue.ts', () => ({ GaplessQueue: class {
  constructor(_ctx: unknown, private cbs: { onStart?: () => void; onEnd?: () => void }) {}
  push() { this.cbs.onStart?.(); } finish() { this.cbs.onEnd?.(); } cancel() {}
} }));
describe('Pocket playback boundary', () => {
  const packet = () => ({ pcm: Buffer.from(new Float32Array([0.25, -0.25]).buffer).toString('base64'), sequence: 0, sampleRate: 24000, duration: 2 / 24000 });
  it('all legacy provider tags resolve to the Pocket mouth', () => {
    for (const provider of ['local', 'cloud', 'web-speech']) expect(createVoiceProvider({ provider }).id).toBe('pocket-tts');
  });
  it('speaks the stored voice unchanged: catalog ids, profiles and retired ids alike, never a swap', () => {
    expect(pocketVoiceId('marius')).toBe('marius'); expect(pocketVoiceId('voice_custom')).toBe('voice_custom');
    expect(pocketVoiceId('af_heart')).toBe('af_heart'); expect(pocketVoiceId('web_male')).toBe('web_male');
    expect(pocketVoiceId(undefined)).toBe('azelma'); expect(pocketVoiceId('')).toBe('azelma');
  });
  it('every spoken line asks for the stored voice and names the default as its fallback, so a missing voice is never silence (round 1 B)', async () => {
    const sent: object[] = [];
    vi.stubGlobal('AudioContext', class { resume() { return Promise.resolve(); } close() { return Promise.resolve(); } });
    vi.spyOn(VoiceSession.prototype, 'request').mockImplementation(async (method: string, params: object = {}, audio?: (p: unknown) => void) => {
      if (method !== 'synth') return {} as never;
      sent.push(params);
      // The daemon chooses: a voice the library lacks comes back spoken in the fallback.
      audio?.(packet()); return { parts: 1, duration: 2 / 24000, voice: 'azelma', missing: 'af_heart' } as never;
    });
    const provider = new PocketVoiceProvider();
    await expect(provider.speak('Hello there.', { voice: 'af_heart' })).resolves.toBeUndefined();
    await expect(provider.speak('Hello there.', {})).resolves.toBeUndefined();
    expect(sent).toEqual([
      { text: 'Hello there.', voice: 'af_heart', fallback: 'azelma' },
      { text: 'Hello there.', voice: 'azelma', fallback: 'azelma' },
    ]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });
  it('a say line echoes its say id on every synth request; a line with none (a voice preview) sends none (Dev Suite fix round 1)', async () => {
    const sent: object[] = [];
    vi.stubGlobal('AudioContext', class { resume() { return Promise.resolve(); } close() { return Promise.resolve(); } });
    vi.spyOn(VoiceSession.prototype, 'request').mockImplementation(async (method: string, params: object = {}, audio?: (p: unknown) => void) => {
      if (method !== 'synth') return {} as never;
      sent.push(params); audio?.(packet()); return { parts: 1, duration: 2 / 24000 } as never;
    });
    const provider = new PocketVoiceProvider();
    await provider.speak('Hello there.', { voice: 'marius', sayId: 'c-1' });
    await provider.speak('Hello there.', { voice: 'marius' });
    expect(sent).toEqual([
      { text: 'Hello there.', voice: 'marius', fallback: 'azelma', sayId: 'c-1' },
      { text: 'Hello there.', voice: 'marius', fallback: 'azelma' },
    ]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });
  it('decodes ordered finite PCM for the existing audio graph', () => expect([...packetPcm(packet(), 0).pcm]).toEqual([0.25, -0.25]));
  it('rejects skipped sequence and invalid durations before playback', () => {
    expect(() => packetPcm(packet(), 1)).toThrow(); expect(() => packetPcm({ ...packet(), duration: NaN }, 0)).toThrow();
  });
  it('rejects non-finite samples before playback', () => {
    expect(() => packetPcm({ ...packet(), pcm: Buffer.from(new Float32Array([Infinity, 0]).buffer).toString('base64') }, 0)).toThrow();
  });
});
describe('the chosen speakers (wake word card 5)', () => {
  const packet = () => ({ pcm: Buffer.from(new Float32Array([0.25, -0.25]).buffer).toString('base64'), sequence: 0, sampleRate: 24000, duration: 2 / 24000 });
  const contexts: { sinkId: string; setSinkId: ReturnType<typeof vi.fn> }[] = [];
  const setup = (refuse: string[] = []) => {
    contexts.length = 0;
    vi.stubGlobal('AudioContext', class {
      sinkId = '';
      setSinkId = vi.fn(async (id: string) => { if (refuse.includes(id)) throw new Error('refused'); this.sinkId = id; });
      constructor() { contexts.push(this); }
      resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
    });
    vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: async () => [
      { kind: 'audioinput', deviceId: 'mv7', label: 'Shure MV7' }, { kind: 'audiooutput', deviceId: 'tv', label: 'TV Speakers' },
    ] } });
    vi.spyOn(VoiceSession.prototype, 'request').mockImplementation(async (method: string, _p: object = {}, audio?: (p: unknown) => void) => {
      if (method !== 'synth') return {} as never;
      audio?.(packet()); return { parts: 1, duration: 2 / 24000 } as never;
    });
  };
  const done = () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); };
  it("the provider's context plays through the speakers chosen in the daemon's settings (audio.output)", async () => {
    setup();
    const provider = new PocketVoiceProvider({ audio: async () => ({ output: { id: 'old-origin', label: 'TV Speakers' } }) });
    await provider.speak('Hello there.', {});
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.setSinkId).toHaveBeenCalledWith('tv');
    done();
  });
  it("a provider made with no options (Test voice, the in-window player) reads the daemon's settings itself", async () => {
    setup();
    const read = vi.fn(async () => ({ ok: true, json: async () => ({ settings: { audio: { output: { id: 'tv', label: 'TV Speakers' } } } }) }));
    vi.stubGlobal('fetch', read);
    await new PocketVoiceProvider().speak('Hello there.', {});
    expect(read).toHaveBeenCalled();
    expect(contexts[0]!.setSinkId).toHaveBeenCalledWith('tv');
    done();
  });
  it('a refused sink still speaks, on the default, and says so', async () => {
    setup(['tv']);
    const { useDeviceNotices, DEVICE_FALLBACK } = await import('../../voice/audioDevices.ts');
    useDeviceNotices.setState({ input: null, output: null });
    const provider = new PocketVoiceProvider({ audio: async () => ({ output: { id: 'tv', label: 'TV Speakers' } }) });
    await expect(provider.speak('Hello there.', {})).resolves.toBeUndefined();
    expect(contexts[0]!.sinkId).toBe('');
    expect(useDeviceNotices.getState().output).toBe(DEVICE_FALLBACK);
    done();
  });
  it("in OBS's browser source the voice is never re-sinked", async () => {
    setup();
    vi.stubGlobal('window', { obsstudio: {} });
    const audio = vi.fn(async () => ({ output: { id: 'tv', label: 'TV Speakers' } }));
    await new PocketVoiceProvider({ audio }).speak('Hello there.', {});
    expect(audio).not.toHaveBeenCalled();
    expect(contexts[0]!.setSinkId).not.toHaveBeenCalled();
    done();
  });
});
