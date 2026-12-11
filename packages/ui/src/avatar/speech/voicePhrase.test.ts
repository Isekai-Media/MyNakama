import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn() }));
vi.mock('./voiceSession.ts', () => ({ VoiceSession: class { request = mock.request; close = mock.close; }, playbackStep: () => undefined }));
vi.mock('./gaplessQueue.ts', () => ({ GaplessQueue: class {
  constructor(_ctx: unknown, private cb: { onStart(): void; onEnd(): void }) {}
  push() { this.cb.onStart(); }
  finish() { this.cb.onEnd(); }
  cancel() { this.cb.onEnd(); }
} }));
import { PlaybackClock, PocketVoiceProvider, type SpokenPhrase } from './voice.ts';

const T0 = 1_762_200_000_000;
/** One Pocket packet of `samples` at 24 kHz. */
const packet = (sequence: number, samples: number) => ({
  sequence, sampleRate: 24000, duration: samples / 24000,
  pcm: Buffer.from(new Float32Array(samples).fill(0.1).buffer).toString('base64'),
});
// Two sentences over the 90-char first-chunk cap: two phrases handed to Pocket.
const LINE = 'The first sentence is long enough to stand alone here. And the second one follows it closely!';

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.clearAllMocks();
  vi.stubGlobal('AudioContext', class { resume = async () => {}; close = async () => {}; });
  // Each phrase: one 1/3 s packet (past the 320 ms lead, so it plays at once).
  mock.request.mockImplementation(async (_m: string, _p: object, audio: (v: object) => void) => { audio(packet(0, 8000)); return { parts: 1, duration: 8000 / 24000 }; });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('PlaybackClock — mirrors the gapless queue in epoch ms', () => {
  it('chunks play back to back, a late chunk starts now (a seam, not a stall), and the rate scales time', () => {
    const c = new PlaybackClock(1);
    expect(c.schedule(1, 1000)).toBe(1000);
    expect(c.schedule(0.5, 1200)).toBe(2000); // queued behind the first
    expect(c.endsAt).toBe(2500);
    expect(c.schedule(1, 4000)).toBe(4000); // synthesis fell behind
    const fast = new PlaybackClock(2);
    fast.schedule(1, 0);
    expect(fast.endsAt).toBe(500);
    expect(new PlaybackClock(9).schedule(1, 0) + 0).toBe(0); // clamped like the queue (≤ 2x)
  });
});

describe('PocketVoiceProvider — one phrase report as each phrase starts playing', () => {
  it('reports each phrase handed to Pocket, in order, at its start, with its end once known', async () => {
    const heard: SpokenPhrase[] = [];
    const provider = new PocketVoiceProvider();
    await provider.speak(LINE, {}, { onPhrase: (p) => heard.push(p) });
    const texts = mock.request.mock.calls.map((c) => (c[1] as { text: string }).text);
    expect(texts.length).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    const third = 1000 / 3;
    expect(heard.length).toBe(1);
    expect(heard[0]).toMatchObject({ index: 0, text: texts[0], startedAt: T0 });
    expect(heard[0]!.endedAt).toBeCloseTo(T0 + third, 3);
    await vi.advanceTimersByTimeAsync(334);
    expect(heard.length).toBe(2);
    expect(heard[1]).toMatchObject({ index: 1, text: texts[1] });
    expect(heard[1]!.startedAt).toBeCloseTo(T0 + third, 3);
    expect(heard[1]!.endedAt).toBeCloseTo(T0 + 2 * third, 3);
    provider.dispose();
  });

  it('a cancelled line reports no phrase that had not started', async () => {
    const heard: SpokenPhrase[] = [];
    const provider = new PocketVoiceProvider();
    await provider.speak(LINE, {}, { onPhrase: (p) => heard.push(p) });
    await vi.advanceTimersByTimeAsync(0);
    provider.cancel(); // barge-in before phrase 1 is heard
    await vi.advanceTimersByTimeAsync(1000);
    expect(heard.map((p) => p.index)).toEqual([0]);
    provider.dispose();
  });
});
