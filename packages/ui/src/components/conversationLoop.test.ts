import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationLoop, type TalkView } from './conversationLoop.ts';
import type { SttCallbacks, SttProvider } from '../avatar/speech/stt.ts';

/** A microphone double: the test speaks partials and finals into the loop. */
function fakeStt() {
  let cb: SttCallbacks = {};
  const stt = {
    id: 'fake', starts: 0, stops: 0,
    isAvailable: () => true,
    start(c: SttCallbacks = {}) { cb = c; this.starts++; },
    stop() { this.stops++; cb.onEnd?.(); },
    dispose() {},
    partial: (t: string) => cb.onPartial?.(t),
    final: (t: string, trace?: string) => (trace ? cb.onFinal?.(t, trace) : cb.onFinal?.(t)),
    error: (e: string) => cb.onError?.(e),
  };
  return stt as typeof stt & SttProvider;
}

function mkLoop(over: { converse?: (t: string, trace?: string) => Promise<{ ok: boolean; reply?: string; skipped?: boolean; error?: string }> } = {}) {
  const stt = fakeStt();
  const sent: string[] = [];
  let busy = { speaking: false, queued: 0 };
  const views: TalkView[] = [];
  const warm = vi.fn();
  const loop = new ConversationLoop({
    stt,
    converse: over.converse ?? (async (t) => { sent.push(t); return { ok: true, reply: 'Hello back!' }; }),
    speaking: async () => busy,
    warm,
    silenceMs: async () => 800,
    onChange: (v) => views.push(v),
  });
  return { loop, stt, sent, views, warm, setBusy: (b: typeof busy) => { busy = b; }, last: () => views.at(-1)! };
}

describe('ConversationLoop — the CLI page microphone', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('mic on warms the voice CLI and listens; a finished thought goes to the CLI after the silence delay', async () => {
    const t = mkLoop();
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.warm).toHaveBeenCalledTimes(1);
    expect(t.last().state).toBe('listening');
    t.stt.final('hey dragon');
    t.stt.final('how are you');
    expect(t.last().heard).toBe('hey dragon how are you'); // the transcription is visible before it is sent
    await vi.advanceTimersByTimeAsync(799);
    expect(t.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.sent).toEqual(['hey dragon how are you']); // one whole thought, one CLI turn
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last()).toMatchObject({ state: 'listening', reply: 'Hello back!' });
  });

  it('a partial is still an open thought: nothing is sent while it evolves', async () => {
    const t = mkLoop();
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('so');
    t.stt.partial('so I was thinking');
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.sent).toEqual([]);
    expect(t.last().heard).toBe('so so I was thinking');
  });

  it('a filler-only utterance never burns a CLI turn', async () => {
    const t = mkLoop();
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('hmm.');
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sent).toEqual([]);
  });

  it('deaf while the dragon thinks and speaks: its own voice through the mic is never sent', async () => {
    let answer!: (r: { ok: boolean; reply?: string }) => void;
    const sent: string[] = [];
    const t = mkLoop({ converse: (text) => { sent.push(text); return new Promise((res) => { answer = res; }); } });
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('tell me a joke');
    await vi.advanceTimersByTimeAsync(800);
    expect(t.last().state).toBe('thinking');
    t.stt.final('echo while thinking');
    t.setBusy({ speaking: true, queued: 0 });
    answer({ ok: true, reply: 'Why did the dragon cross the road?' });
    await vi.advanceTimersByTimeAsync(200);
    expect(t.last().state).toBe('speaking');
    t.stt.final('why did the dragon cross the road'); // the speakers, heard by the mic
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.last().state).toBe('speaking');
    t.setBusy({ speaking: false, queued: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last().state).toBe('listening');
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual(['tell me a joke']);
  });

  it('the echo of the reply’s last words, heard as the mouth frees, is never sent after the mic reopens', async () => {
    const t = mkLoop();
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('say goodnight');
    t.setBusy({ speaking: true, queued: 0 });
    await vi.advanceTimersByTimeAsync(800 + 200);
    expect(t.last().state).toBe('speaking');
    t.stt.final('goodnight everyone'); // the speakers' tail, finalised by the mic
    t.setBusy({ speaking: false, queued: 0 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.last().state).toBe('listening');
    expect(t.sent).toEqual(['say goodnight']);
  });

  it('a failed turn is shown, and the loop keeps listening', async () => {
    const t = mkLoop({ converse: async () => ({ ok: false, error: 'the CLI did not reply in time' }) });
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('are you there');
    await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(300);
    expect(t.last()).toMatchObject({ state: 'listening', error: 'the CLI did not reply in time' });
  });

  it('mic off discards the thought already heard and invalidates late recognition', async () => {
    const t = mkLoop();
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('one last thing');
    t.loop.stop();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('late result');
    expect(t.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last().state).toBe('off');
  });

  it('an alert or mention before any mic turn drops buffered and delayed recognition, including after reverb', async () => {
    const t = mkLoop(); t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('unfinished thought');
    t.setBusy({ speaking: true, queued: 1 });
    t.loop.speechActivity();
    t.stt.final('viewer alert echoed');
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sent).toEqual([]);
    expect(t.last().state).toBe('speaking');
    t.setBusy({ speaking: false, queued: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last().state).toBe('listening');
    expect(t.stt.starts).toBe(2);
    t.loop.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('speech status failure turns capture off instead of estimating a safe time', async () => {
    const stt = fakeStt();
    const loop = new ConversationLoop({ stt, converse: vi.fn(), speaking: async () => { throw Error('offline'); }, warm() {}, silenceMs: async () => 800, onChange() {} });
    loop.start(); loop.speechActivity();
    await vi.advanceTimersByTimeAsync(1000);
    expect(loop.current).toMatchObject({ state: 'off' });
    expect(loop.current.error).toMatch(/speech/i);
    loop.dispose(); expect(vi.getTimerCount()).toBe(0);
  });

  it('a microphone error turns the loop off and says why', async () => {
    const t = mkLoop();
    t.loop.start();
    await vi.advanceTimersByTimeAsync(0);
    t.stt.error('Permission denied');
    expect(t.last()).toMatchObject({ state: 'off', error: 'Permission denied' });
  });
});

describe('ConversationLoop — the dev-event trace echo', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const withTraces = () => {
    const calls: unknown[][] = [];
    const t = mkLoop({ converse: async (...args: unknown[]) => { calls.push(args); return { ok: true, reply: 'ok' }; } });
    const final = (text: string, trace?: string) => (t.stt as unknown as { final: (x: string, y?: string) => void }).final(text, trace);
    return { t, calls, final };
  };
  it('echoes the trace of the thought`s last final with the turn', async () => {
    const { t, calls, final } = withTraces();
    t.loop.start(); await vi.advanceTimersByTimeAsync(0);
    final('hey dragon', 't-aaaaaaaaaaaa'); final('wave at the chat', 't-bbbbbbbbbbbb');
    await vi.advanceTimersByTimeAsync(800);
    expect(calls).toEqual([['hey dragon wave at the chat', 't-bbbbbbbbbbbb']]);
  });
  it('the same sentence said twice sends two turns, each with its own trace', async () => {
    const { t, calls, final } = withTraces();
    t.loop.start(); await vi.advanceTimersByTimeAsync(0);
    final('wave at the chat', 't-aaaaaaaaaaaa'); await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(1000); // the reply is spoken and the mic reopens
    final('wave at the chat', 't-cccccccccccc'); await vi.advanceTimersByTimeAsync(800);
    expect(calls).toEqual([['wave at the chat', 't-aaaaaaaaaaaa'], ['wave at the chat', 't-cccccccccccc']]);
  });
  it('with dev events off (no trace) the turn is sent exactly as before, and a dropped capture forgets the trace', async () => {
    const { t, calls, final } = withTraces();
    t.loop.start(); await vi.advanceTimersByTimeAsync(0);
    final('hello', 't-aaaaaaaaaaaa');
    t.loop.speechActivity(); // the dragon spoke over the thought: the capture is dropped with its trace
    await vi.advanceTimersByTimeAsync(2000);
    final('hello again'); await vi.advanceTimersByTimeAsync(800);
    expect(calls).toEqual([['hello again']]);
  });
});
