// The body keeps time with the voice (slice A, ask V1): the voice reports its planned end once its last chunk is
// scheduled (`onEndsAt`, the playback clock's), the renderer keeps it with the say's id, and the VoiceState it hands the
// stage each frame carries both while the line plays. Additive only: a caller with no `onEndsAt` sees what it saw.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn() }));
vi.mock('./voiceSession.ts', () => ({ VoiceSession: class { request = mock.request; close = mock.close; }, playbackStep: () => undefined }));
vi.mock('./gaplessQueue.ts', () => ({ GaplessQueue: class {
  constructor(_ctx: unknown, private cb: { onStart(): void; onEnd(): void }) {}
  push() { this.cb.onStart(); }
  finish() { this.cb.onEnd(); }
  cancel() { this.cb.onEnd(); }
} }));
// A passthrough, so one test can make the chunker yield nothing (a line that reaches the clock with no chunk scheduled).
const chunker = vi.hoisted(() => ({ empty: false }));
vi.mock('@nakama/contracts/ttsChunker', async (real) => {
  const mod = await real<typeof import('@nakama/contracts/ttsChunker')>();
  return { ...mod, chunkForSynthesis: (...a: Parameters<typeof mod.chunkForSynthesis>) => (chunker.empty ? [] : mod.chunkForSynthesis(...a)) };
});
import { PocketVoiceProvider, type SpeakCallbacks } from './voice.ts';
import { voiceFrame } from '../face/jaw.ts';
import { AvatarRenderer } from '../renderer/renderer.ts';

const T0 = 1_762_200_000_000;
const packet = (sequence: number, samples: number) => ({
  sequence, sampleRate: 24000, duration: samples / 24000,
  pcm: Buffer.from(new Float32Array(samples).fill(0.1).buffer).toString('base64'),
});
const LINE = 'The first sentence is long enough to stand alone here. And the second one follows it closely!';

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.clearAllMocks();
  vi.stubGlobal('AudioContext', class { resume = async () => {}; close = async () => {}; });
  mock.request.mockImplementation(async (_m: string, _p: object, audio: (v: object) => void) => { audio(packet(0, 8000)); return { parts: 1, duration: 8000 / 24000 }; });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); chunker.empty = false; });

describe('voice.ts: onEndsAt, once the last chunk is scheduled', () => {
  it('reports the planned end once, after every phrase is scheduled: the playback clock\'s end', async () => {
    const ends: number[] = [];
    const provider = new PocketVoiceProvider();
    await provider.speak(LINE, {}, { onEndsAt: (t) => ends.push(t) });
    expect(mock.request).toHaveBeenCalledTimes(2);
    expect(ends).toHaveLength(1);
    expect(ends[0]).toBeCloseTo(T0 + 2 * (1000 / 3), 3); // two 1/3 s phrases back to back
    provider.dispose();
  });
  it('the rate scales it as the clock does', async () => {
    const ends: number[] = [];
    const provider = new PocketVoiceProvider();
    await provider.speak(LINE, { rate: 2 }, { onEndsAt: (t) => ends.push(t) });
    expect(ends[0]).toBeCloseTo(T0 + (1000 / 3), 3);
    provider.dispose();
  });
  it('a line that schedules nothing reports no planned end (never a 0 the window would read as passed)', async () => {
    const ends: number[] = [];
    const provider = new PocketVoiceProvider();
    chunker.empty = true;
    await provider.speak(LINE, {}, { onEndsAt: (t) => ends.push(t) });
    expect(mock.request).not.toHaveBeenCalled();
    expect(ends).toEqual([]);
    provider.dispose();
  });
  it('a caller with no onEndsAt plays as before', async () => {
    const provider = new PocketVoiceProvider();
    const cb: SpeakCallbacks = { onStart: vi.fn(), onEnd: vi.fn() };
    await provider.speak(LINE, {}, cb);
    expect(cb.onStart).toHaveBeenCalled();
    expect(cb.onEnd).toHaveBeenCalled();
    provider.dispose();
  });
});

describe('face/jaw.ts: voiceFrame', () => {
  const heard = { level: 0.4, live: true };
  it('no timing: exactly the old three fields', () => {
    expect(voiceFrame(true, heard)).toEqual({ speaking: true, level: 0.4, live: true });
    expect(Object.keys(voiceFrame(true, heard, {}))).toEqual(['speaking', 'level', 'live']);
  });
  it('the timing rides only while the line plays', () => {
    expect(voiceFrame(true, heard, { sayId: 's1', endsAt: 5000 })).toEqual({ speaking: true, level: 0.4, live: true, sayId: 's1', endsAt: 5000 });
    expect(voiceFrame(false, heard, { sayId: 's1', endsAt: 5000 })).toEqual({ speaking: false, level: 0.4, live: true });
    expect(voiceFrame(true, heard, { endsAt: NaN })).toEqual({ speaking: true, level: 0.4, live: true });
    expect(voiceFrame(true, heard, { endsAt: 0 })).toEqual({ speaking: true, level: 0.4, live: true });
    expect(voiceFrame(true, heard, { endsAt: -1 })).toEqual({ speaking: true, level: 0.4, live: true });
  });
});

describe('renderer.ts: the say\'s timing', () => {
  /** A renderer stand-in for `say` (renderer.sayPhrase.test.ts's pattern). */
  const target = () => {
    let speakCb: SpeakCallbacks | undefined;
    const t = {
      sayToken: 0, broadcastAudio: true, thinkText: null, speaking: false, sayTiming: {} as Record<string, unknown>,
      clearVisualSay: vi.fn(), visualOnlySay: vi.fn(), setThinking: vi.fn(), log: vi.fn(), wakeFrames: vi.fn(),
      firePendingReaction: () => false, faceCameraForSpeech: vi.fn(), ensureProvider: async () => undefined,
      voice: { cancel: vi.fn(), speak: vi.fn(async (_t: string, _p: object, cb?: SpeakCallbacks) => { speakCb = cb; }) },
      opts: { callbacks: { onSayPhrase: vi.fn(), onSayDone: vi.fn() } },
    };
    const say = (text: string, opts: object) => (AvatarRenderer.prototype as unknown as { say: (t: string, o: object) => void }).say.call(t as never, text, opts);
    return { t, say, cb: () => speakCb };
  };
  it('a say keeps its id; the planned end joins it when the voice reports it', async () => {
    vi.useRealTimers();
    const r = target();
    r.say('Hello there.', { sayId: 's7' });
    expect(r.t.sayTiming).toEqual({ sayId: 's7' });
    await vi.waitFor(() => expect(r.cb()?.onEndsAt).toBeTypeOf('function'));
    r.cb()!.onEndsAt!(12345);
    expect(r.t.sayTiming).toEqual({ sayId: 's7', endsAt: 12345 });
  });
  it('a newer say drops the old timing, and the old line\'s late report is ignored', async () => {
    vi.useRealTimers();
    const r = target();
    r.say('Hello there.', { sayId: 's7' });
    await vi.waitFor(() => expect(r.cb()?.onEndsAt).toBeTypeOf('function'));
    const old = r.cb()!;
    r.say('A local line.', { local: true });
    expect(r.t.sayTiming).toEqual({});
    old.onEndsAt!(999);
    expect(r.t.sayTiming).toEqual({});
  });
});
