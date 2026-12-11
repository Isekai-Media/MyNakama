import { expect, it, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import type { SpeakCallbacks } from '../speech/voice.ts';

function deferred() { let resolve!: () => void; let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function fixture() {
  const provider = deferred(), playback = deferred(); let callbacks: SpeakCallbacks | undefined;
  const target = {
    sayToken: 0, broadcastAudio: false, thinkText: null, speaking: false, disposed: false,
    clearVisualSay: vi.fn(), setThinking: vi.fn(), log: vi.fn(), wakeFrames: vi.fn(), releaseReplyHold: vi.fn(),
    firePendingReaction: () => false, faceCameraForSpeech: vi.fn(),
    ensureProvider: () => provider.promise,
    voice: { cancel: vi.fn(), speak: vi.fn((_text: string, _opts: object, cb?: SpeakCallbacks) => { callbacks = cb; return playback.promise; }) },
    opts: { callbacks: { onSayDone: vi.fn(), onError: vi.fn() } },
    say: (AvatarRenderer.prototype as any).say,
  };
  const preview = () => AvatarRenderer.prototype.previewSay.call(target as never, 'local sample', { voice: 'marius' });
  return { target, provider, playback, preview, callbacks: () => callbacks };
}
it('returns a lifetime through deferred provider resolution and real playback, independent of onEnd', async () => {
  const f = fixture(); const done = vi.fn(); const lifetime = f.preview();
  expect(lifetime).toBeInstanceOf(Promise);
  void Promise.resolve(lifetime).then(done);
  await Promise.resolve(); expect(done).not.toHaveBeenCalled();
  f.provider.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(f.target.voice.speak).toHaveBeenCalledWith('local sample', expect.objectContaining({ voice: 'marius' }), expect.any(Object));
  f.callbacks()?.onEnd?.(); await Promise.resolve(); expect(done).not.toHaveBeenCalled();
  f.playback.resolve(); await lifetime; expect(done).toHaveBeenCalledOnce();
  expect(f.target.opts.callbacks.onSayDone).not.toHaveBeenCalled();
});
it.each(['provider', 'playback'] as const)('settles a known %s error without leaving an audition pending', async phase => {
  const f = fixture(); const lifetime = f.preview(); expect(lifetime).toBeInstanceOf(Promise);
  if (phase === 'provider') f.provider.reject(new Error('failed'));
  else { f.provider.resolve(); await Promise.resolve(); f.playback.reject(new Error('failed')); }
  await lifetime; expect(f.target.opts.callbacks.onError).toHaveBeenCalledOnce();
});

it('silence during provider resolution prevents later playback and does not claim settlement early', async () => {
  const f = fixture(); const done = vi.fn(); const lifetime = f.preview(); void lifetime.then(done);
  AvatarRenderer.prototype.handleCommand.call(f.target as never, { cmd: 'silence' });
  await Promise.resolve(); expect(done).not.toHaveBeenCalled();
  f.provider.resolve(); await lifetime;
  expect(f.target.voice.speak).not.toHaveBeenCalled(); expect(done).toHaveBeenCalledOnce();
});
it('cancellation during audio waits for the provider promise, not the silence command', async () => {
  const f = fixture(); f.provider.resolve(); const done = vi.fn(); const lifetime = f.preview(); void lifetime.then(done);
  await Promise.resolve(); await Promise.resolve();
  AvatarRenderer.prototype.handleCommand.call(f.target as never, { cmd: 'silence' });
  expect(f.target.voice.cancel).toHaveBeenCalled(); await Promise.resolve(); expect(done).not.toHaveBeenCalled();
  f.playback.resolve(); await lifetime; expect(done).toHaveBeenCalledOnce();
});
it('a disposed renderer cannot begin audio when deferred provider resolution completes', async () => {
  const f = fixture(); const lifetime = f.preview();
  f.target.disposed = true; // dispose() sets this before cancelling providers; no GPU/device in this fixture.
  f.provider.resolve(); await lifetime; expect(f.target.voice.speak).not.toHaveBeenCalled();
});
it('superseding during provider resolution plays only the newest local line', async () => {
  const f = fixture(); const first = f.preview(), second = f.preview();
  f.provider.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(f.target.voice.speak).toHaveBeenCalledTimes(1);
  await first; const done = vi.fn(); void second.then(done); await Promise.resolve(); expect(done).not.toHaveBeenCalled();
  f.playback.resolve(); await second; expect(done).toHaveBeenCalledOnce();
});
