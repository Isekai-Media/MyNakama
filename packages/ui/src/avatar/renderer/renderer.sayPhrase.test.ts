import { describe, expect, it, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import type { SpeakCallbacks } from '../speech/voice.ts';

const phrase = { index: 0, text: 'Hello there.', startedAt: 1000 };

/** A renderer stand-in for `say` (the silence test's pattern): its voice plays one phrase. */
function target(over: Record<string, unknown> = {}) {
  const onSayPhrase = vi.fn();
  let speakCb: SpeakCallbacks | undefined;
  const t = {
    sayToken: 0, broadcastAudio: true, thinkText: null, speaking: false,
    clearVisualSay: vi.fn(), visualOnlySay: vi.fn(), setThinking: vi.fn(), log: vi.fn(), wakeFrames: vi.fn(),
    firePendingReaction: () => false, faceCameraForSpeech: vi.fn(),
    ensureProvider: async () => undefined,
    voice: { cancel: vi.fn(), speak: vi.fn(async (_t: string, _p: object, cb?: SpeakCallbacks) => { speakCb = cb; }) },
    opts: { callbacks: { onSayPhrase, onSayDone: vi.fn() } },
    ...over,
  };
  const say = (text: string, opts: object) => (AvatarRenderer.prototype as unknown as { say: (t: string, o: object) => void }).say.call(t as never, text, opts);
  return { t, say, onSayPhrase, phraseCb: () => speakCb?.onPhrase };
}

describe('renderer say — the phrase report is forwarded only for a daemon line this renderer plays', () => {
  it('a daemon non-owner keeps visuals but never synthesizes or reports completion', async () => {
    const r = target();
    r.say('Hello there.', { sayId: 's7', audioOwner: false });
    await Promise.resolve();
    expect(r.t.visualOnlySay).toHaveBeenCalled();
    expect(r.t.voice.speak).not.toHaveBeenCalled();
    expect(r.t.opts.callbacks.onSayDone).not.toHaveBeenCalled();
  });
  it('explicit ownership overrides stale preview mute; an absent field still uses the old rule', async () => {
    const r = target({ broadcastAudio: false });
    r.say('Hello there.', { sayId: 's7', audioOwner: true });
    await vi.waitFor(() => expect(r.t.voice.speak).toHaveBeenCalled());
  });
  it('local auditions ignore recipient ownership', async () => {
    const r = target({ broadcastAudio: false });
    r.say('Hello there.', { local: true, audioOwner: false });
    await vi.waitFor(() => expect(r.t.voice.speak).toHaveBeenCalled());
  });
  it('an audio renderer forwards each phrase with its sayId', async () => {
    const r = target();
    r.say('Hello there.', { sayId: 's7' });
    await vi.waitFor(() => expect(r.phraseCb()).toBeTypeOf('function'));
    r.phraseCb()!(phrase);
    expect(r.onSayPhrase).toHaveBeenCalledWith('s7', phrase);
  });

  it('a muted renderer (the studio while OBS is live) never speaks, so never reports', async () => {
    const r = target({ broadcastAudio: false });
    r.say('Hello there.', { sayId: 's7' });
    await Promise.resolve();
    expect(r.t.visualOnlySay).toHaveBeenCalled();
    expect(r.t.voice.speak).not.toHaveBeenCalled();
    expect(r.onSayPhrase).not.toHaveBeenCalled();
  });

  it('a studio audition (local, no sayId) never reaches the hub', async () => {
    const r = target();
    r.say('Hello there.', { local: true });
    await vi.waitFor(() => expect(r.phraseCb()).toBeTypeOf('function'));
    r.phraseCb()!(phrase);
    expect(r.onSayPhrase).not.toHaveBeenCalled();
  });

  it('a phrase from a line a newer say has superseded is not forwarded', async () => {
    const r = target();
    r.say('Hello there.', { sayId: 's7' });
    await vi.waitFor(() => expect(r.phraseCb()).toBeTypeOf('function'));
    const stale = r.phraseCb()!;
    r.t.sayToken++; // a newer say took the mouth
    stale(phrase);
    expect(r.onSayPhrase).not.toHaveBeenCalled();
  });
});
