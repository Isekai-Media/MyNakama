import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn(), step: vi.fn(), push: vi.fn(), finish: vi.fn(), cancel: vi.fn() }));
vi.mock('./voiceSession.ts', () => ({ VoiceSession: class { request = mock.request; close = mock.close; }, playbackStep: mock.step }));
vi.mock('./gaplessQueue.ts', () => ({ GaplessQueue: class {
  constructor(_ctx: unknown, private cb: { onStart(): void; onEnd(): void }) {}
  push(pcm: Float32Array) { mock.push(pcm); this.cb.onStart(); }
  finish() { mock.finish(); this.cb.onEnd(); }
  cancel() { mock.cancel(); this.cb.onEnd(); }
} }));
import { PocketVoiceProvider } from './voice.ts';
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('AudioContext', class { resume = async () => {}; close = async () => {}; });
});
afterEach(() => vi.unstubAllGlobals());
it('holds the initial PCM, flushes a short final line and reports synthesis separately from playback completion', async () => {
  mock.request.mockImplementation(async (_method, _params, audio) => {
    audio({ sequence: 0, pcm: Buffer.from(new Float32Array([0.1]).buffer).toString('base64'), sampleRate: 24000, duration: 1 / 24000 });
    expect(mock.push).not.toHaveBeenCalled();
    return { parts: 1, duration: 1 / 24000 };
  });
  const provider = new PocketVoiceProvider(); await provider.speak('Hi.', {});
  expect(mock.push).toHaveBeenCalledOnce(); expect(mock.finish).toHaveBeenCalledOnce();
  expect(mock.step.mock.calls.map(call => call[1])).toEqual(['tts.lineSynthesized', 'tts.firstPlayback', 'tts.playbackEnd']);
  provider.dispose();
});
it('cancels an in-flight stream, ignores its late packet and never reports successful playback', async () => {
  let emit!: (value: object) => void, reject!: (error: Error) => void;
  mock.request.mockImplementation((_method, _params, audio) => { emit = audio; return new Promise((_resolve, fail) => { reject = fail; }); });
  mock.close.mockImplementation(() => reject?.(new Error('cancelled')));
  const provider = new PocketVoiceProvider(); const speaking = provider.speak('Hi.', {}).catch(String);
  await vi.waitFor(() => expect(emit).toBeTypeOf('function'));
  provider.cancel(); emit({ malformed: true });
  expect(await speaking).toContain('cancelled'); expect(mock.push).not.toHaveBeenCalled(); expect(mock.step).not.toHaveBeenCalled();
  provider.dispose();
});
