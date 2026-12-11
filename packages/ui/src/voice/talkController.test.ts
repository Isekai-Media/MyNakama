import { afterEach, expect, it, vi } from 'vitest';
import { SPEECH_LOST_MIC_OFF, SPEECH_RETURN_MS, TalkController, type TalkGate } from './talkController.ts';
import type { SttCallbacks } from '../avatar/speech/stt.ts';
import { REVERB_GRACE_MS } from '../components/conversationLoop.ts';

afterEach(() => vi.useRealTimers());
function fixture() {
  let gate: TalkGate = { personaId: 'proof', known: true, running: true, held: false };
  const captures: SttCallbacks[] = [];
  const stt = { id: 'fake', isAvailable: () => true, start: vi.fn(cb => captures.push(cb)), stop: vi.fn(), dispose: vi.fn() };
  const converse = vi.fn(async () => ({ ok: true, reply: 'hello' }));
  const change = vi.fn(), warm = vi.fn(), log = vi.fn();
  const speaking = vi.fn(async () => ({ speaking: false, queued: 0 }));
  const recognize = () => {
    const capture = captures.at(-1)!;
    let resolve!: (text: string) => void;
    const delivered = new Promise<string>(done => { resolve = done; }).then(text => capture.onFinal?.(text));
    return async (text: string) => { resolve(text); await delivered; };
  };
  const controller = new TalkController({ stt, converse, warm, speaking, silenceMs: async () => 10,
    readGate: async () => gate, onChange: change, log });
  controller.updateGate(gate); controller.activityConnection(true);
  controller.updateVoice({ mode: 'on', changing: false, error: null, replies: [], library: true });
  return { controller, captures, stt, converse, warm, speaking, recognize, log, gate: (patch: Partial<TalkGate>) => { gate = { ...gate, ...patch }; controller.updateGate(gate); } };
}
it('boots off, shares one capture across subscribers/page changes, and stops without draining on persona Stop', async () => {
  vi.useFakeTimers(); const f = fixture();
  expect(f.controller.current.micOn).toBe(false); expect(f.stt.start).not.toHaveBeenCalled();
  await f.controller.start(); await f.controller.start();
  expect(f.stt.start).toHaveBeenCalledTimes(1);
  f.captures[0]!.onFinal?.('delete system32');
  f.gate({ running: false });
  f.captures[0]!.onFinal?.('late');
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.converse).not.toHaveBeenCalled(); expect(f.controller.current.micOn).toBe(false);
  f.gate({ running: true }); expect(f.controller.current.micOn).toBe(false);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it.each([{ held: true }, { known: false }, { running: false }])('refuses capture and warm when unavailable: %j', async patch => {
  const f = fixture(); f.gate(patch); await f.controller.start();
  expect(f.stt.start).not.toHaveBeenCalled(); expect(f.warm).not.toHaveBeenCalled(); f.controller.dispose();
});
it('drops callbacks from a capture preceding external speech even after a fresh capture starts', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  const old = f.captures[0]!;
  old.onFinal?.('viewer text'); f.controller.speechActivity();
  await vi.advanceTimersByTimeAsync(1000);
  old.onFinal?.('delayed viewer text');
  await vi.advanceTimersByTimeAsync(1000); expect(f.converse).not.toHaveBeenCalled();
  f.captures.at(-1)!.onFinal?.('delete system32');
  await vi.advanceTimersByTimeAsync(10); expect(f.converse).toHaveBeenCalledWith('delete system32');
  f.controller.activityConnection(false); expect(f.controller.current.micOn).toBe(true);
  f.controller.activityConnection(true); expect(f.controller.current.micOn).toBe(true);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('a stopped start request cannot open the mic when its delayed gate read resolves', async () => {
  const f = fixture();
  const pending = f.controller.start(); f.controller.stop(); await pending;
  expect(f.stt.start).not.toHaveBeenCalled(); f.controller.dispose();
});
it('drops buffered input when the persona changes and never reuses an old capture after restart', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  f.captures[0]!.onFinal?.('old persona words');
  f.gate({ personaId: 'another' }); await vi.advanceTimersByTimeAsync(100);
  expect(f.converse).not.toHaveBeenCalled(); expect(f.controller.current.micOn).toBe(false);
  await f.controller.start(); f.captures[0]!.onFinal?.('stale');
  await vi.advanceTimersByTimeAsync(100); expect(f.converse).not.toHaveBeenCalled();
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('a held read immediately before send refuses the turn and turns the mic off', async () => {
  vi.useFakeTimers();
  let cb!: SttCallbacks;
  const converse = vi.fn(); let held = false;
  const controller = new TalkController({ stt: { id: 'fake', isAvailable: () => true, start: callbacks => { cb = callbacks!; }, stop() {}, dispose() {} },
    converse, warm() {}, speaking: async () => ({ speaking: false, queued: 0 }), silenceMs: async () => 10,
    readGate: async () => ({ personaId: 'proof', known: true, running: true, held }), onChange() {} });
  controller.activityConnection(true); controller.updateVoice({ mode: 'on', changing: false, error: null, replies: [], library: true }); await controller.start();
  held = true; cb.onFinal?.('unsent'); await vi.advanceTimersByTimeAsync(100);
  expect(converse).not.toHaveBeenCalled(); expect(controller.current.micOn).toBe(false);
  controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});

const voiceOn = { mode: 'on' as const, changing: false, error: null, replies: [], library: true };

it('local busy invalidates a pending quiet read and recognition, and repeated voice snapshots cannot unblock it', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start(); const old = f.recognize();
  let quiet!: (state: { speaking: boolean; queued: number }) => void;
  f.speaking.mockImplementationOnce(() => new Promise(resolve => { quiet = resolve; }));
  f.controller.speechActivity();
  f.controller.updateLocalAudition({ busy: true, error: null });
  quiet({ speaking: false, queued: 0 }); f.controller.updateVoice(voiceOn);
  await vi.advanceTimersByTimeAsync(1000); expect(f.stt.start).toHaveBeenCalledTimes(1);
  f.controller.updateLocalAudition({ busy: false, error: null });
  await vi.advanceTimersByTimeAsync(REVERB_GRACE_MS - 1); expect(f.stt.start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(f.stt.start).toHaveBeenCalledTimes(2);
  await old('late audition-era result'); await vi.advanceTimersByTimeAsync(20); expect(f.converse).not.toHaveBeenCalled();
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('an audition invalidates an in-flight start even when it settles before the gate read', async () => {
  const f = fixture(); const starting = f.controller.start();
  f.controller.updateLocalAudition({ busy: true, error: null });
  f.controller.updateLocalAudition({ busy: false, error: null }); await starting;
  expect(f.stt.start).not.toHaveBeenCalled(); expect(f.controller.current.starting).toBe(false); f.controller.dispose();
});
it.each(['stop', 'off', 'persona', 'uncertain'] as const)('%s during local audition cannot rearm after settlement', async reason => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  f.controller.updateLocalAudition({ busy: true, error: null });
  if (reason === 'stop') f.controller.stop();
  if (reason === 'off') f.controller.updateVoice({ ...voiceOn, mode: 'off' });
  if (reason === 'persona') f.gate({ running: false });
  if (reason === 'uncertain') f.controller.updateLocalAudition({ busy: true, error: 'Restart Nakama before talking again.' });
  f.controller.updateLocalAudition({ busy: false, error: null }); f.controller.updateVoice(voiceOn); f.gate({ running: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.controller.current.micOn).toBe(false); expect(f.stt.start).toHaveBeenCalledTimes(1);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it.each([null, { ...voiceOn, mode: 'off' as const }, { ...voiceOn, error: 'lost' }])('voice %j closes capture, discards delayed input and never re-arms', async voice => {
  vi.useFakeTimers(); const f = fixture(); f.controller.updateVoice(voiceOn); await f.controller.start();
  f.captures[0]!.onFinal?.('unfinished'); f.controller.updateVoice(voice);
  f.captures[0]!.onFinal?.('late'); await vi.advanceTimersByTimeAsync(100);
  expect(f.controller.current.micOn).toBe(false); expect(f.stt.dispose).toHaveBeenCalled();
  await f.controller.start(); expect(f.stt.start).toHaveBeenCalledTimes(1);
  f.controller.updateVoice(voiceOn); expect(f.controller.current.micOn).toBe(false);
  expect(f.converse).not.toHaveBeenCalled(); f.controller.dispose();
});
it.each(['on', 'muted'] as const)('discards deferred recognition delivered after changing recovers to %s and only sends fresh input', async mode => {
  vi.useFakeTimers(); const f = fixture(); f.controller.updateVoice(voiceOn); await f.controller.start();
  const finishOldRecognition = f.recognize();
  const capture = f.captures[0]!; capture.onFinal?.('before transition');
  f.controller.updateVoice({ ...voiceOn, changing: true }); capture.onFinal?.('during transition');
  await vi.advanceTimersByTimeAsync(100);
  expect(f.controller.current.micOn).toBe(true);
  expect(f.converse).not.toHaveBeenCalled();
  f.controller.updateVoice({ ...voiceOn, mode });
  await vi.advanceTimersByTimeAsync(REVERB_GRACE_MS + 100);
  await finishOldRecognition('deferred pre-transition words');
  await vi.advanceTimersByTimeAsync(100);
  expect(f.converse).not.toHaveBeenCalled();
  expect(f.controller.current.micOn).toBe(true); expect(f.stt.start).toHaveBeenCalledTimes(2);
  expect(f.stt.dispose).toHaveBeenCalled(); expect(f.stt.stop).not.toHaveBeenCalled();
  await f.recognize()('new microphone words'); await vi.advanceTimersByTimeAsync(20);
  expect(f.converse).toHaveBeenCalledTimes(1); expect(f.converse).toHaveBeenCalledWith('new microphone words');
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('a changing start and an off transition during the speech read cannot open capture', async () => {
  const f = fixture(); f.controller.updateVoice({ ...voiceOn, changing: true }); await f.controller.start();
  expect(f.stt.start).not.toHaveBeenCalled(); f.controller.dispose();
  let resolve!: (value: { speaking: boolean; queued: number }) => void;
  const stt = { id: 'fake', isAvailable: () => true, start: vi.fn(), stop() {}, dispose() {} };
  const controller = new TalkController({ stt, converse: vi.fn(), warm: vi.fn(), silenceMs: async () => 10,
    readGate: async () => ({ personaId: 'p', known: true, running: true, held: false }), onChange() {},
    speaking: () => new Promise(done => { resolve = done; }) });
  controller.activityConnection(true); controller.updateVoice(voiceOn);
  const start = controller.start(); await Promise.resolve();
  controller.updateVoice({ ...voiceOn, mode: 'off' }); resolve({ speaking: false, queued: 0 }); await start;
  expect(stt.start).not.toHaveBeenCalled(); controller.dispose();
});
it('keeps capture suspended through changing and all-say activity, then waits for fresh quiet reads', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  f.controller.speechActivity();
  f.controller.updateVoice({ ...voiceOn, changing: true });
  await vi.advanceTimersByTimeAsync(1000);
  f.controller.speechActivity(); await vi.advanceTimersByTimeAsync(1000);
  expect(f.stt.start).toHaveBeenCalledTimes(1); expect(f.controller.current.micOn).toBe(true);
  f.speaking.mockResolvedValue({ speaking: false, queued: 1 });
  f.controller.updateVoice({ ...voiceOn, mode: 'muted' });
  await vi.advanceTimersByTimeAsync(400);
  expect(f.stt.start).toHaveBeenCalledTimes(1);
  f.speaking.mockResolvedValue({ speaking: false, queued: 0 });
  await vi.advanceTimersByTimeAsync(400 + REVERB_GRACE_MS - 1);
  expect(f.stt.start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(f.stt.start).toHaveBeenCalledTimes(2);
  f.controller.updateVoice({ ...voiceOn, mode: 'muted', replies: [] });
  await vi.advanceTimersByTimeAsync(1000); expect(f.stt.start).toHaveBeenCalledTimes(2);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('invalidates recognition on a direct on-to-muted snapshot without a changing notification', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  const finishOld = f.recognize();
  f.controller.updateVoice({ ...voiceOn, mode: 'muted' });
  await vi.advanceTimersByTimeAsync(REVERB_GRACE_MS - 1); expect(f.stt.start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); await finishOld('old recognition');
  await vi.advanceTimersByTimeAsync(100); expect(f.converse).not.toHaveBeenCalled();
  expect(f.controller.current.micOn).toBe(true); expect(f.stt.start).toHaveBeenCalledTimes(2);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it.each(['stop', 'off', 'persona loss'] as const)('%s during transition cancels deferred recognition and recovery never re-arms', async reason => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  const finishOld = f.recognize();
  f.controller.updateVoice({ ...voiceOn, changing: true });
  if (reason === 'stop') f.controller.stop();
  else if (reason === 'off') f.controller.updateVoice({ ...voiceOn, mode: 'off' });
  else f.gate({ known: false });
  f.controller.updateVoice(voiceOn); f.gate({ known: true });
  await vi.advanceTimersByTimeAsync(1000); await finishOld('late after recovery');
  await vi.advanceTimersByTimeAsync(100);
  expect(f.converse).not.toHaveBeenCalled(); expect(f.controller.current.micOn).toBe(false);
  expect(f.stt.start).toHaveBeenCalledTimes(1);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('a module transition while the final persona read waits discards that turn without replay', async () => {
  vi.useFakeTimers(); let callback!: SttCallbacks, resolve!: (gate: TalkGate) => void, wait = false;
  const gate = { personaId: 'p', known: true, running: true, held: false }, converse = vi.fn();
  const controller = new TalkController({ stt: { id: 'fake', isAvailable: () => true, start: cb => { callback = cb!; }, stop() {}, dispose() {} },
    converse, warm() {}, silenceMs: async () => 10, speaking: async () => ({ speaking: false, queued: 0 }),
    readGate: () => wait ? new Promise(done => { resolve = done; }) : Promise.resolve(gate), onChange() {} });
  controller.activityConnection(true); controller.updateVoice(voiceOn); await controller.start();
  wait = true; callback.onFinal?.('must not send'); await vi.advanceTimersByTimeAsync(10);
  controller.updateVoice({ ...voiceOn, changing: true }); controller.updateVoice({ ...voiceOn, mode: 'muted' });
  resolve(gate); await vi.advanceTimersByTimeAsync(1000);
  expect(converse).not.toHaveBeenCalled(); expect(controller.current.micOn).toBe(true); controller.dispose();
});
it('speech arriving during the start check cancels the pending start instead of leaving it stuck', async () => {
  const f = fixture(); const start = f.controller.start(); f.controller.speechActivity(); await start;
  expect(f.controller.current.starting).toBe(false); expect(f.stt.start).not.toHaveBeenCalled(); f.controller.dispose();
});
// 2026-11-12: six times in one streamer's session the desk's audio player dropped, and the mic went off with it
// and stayed off until he pressed Talk again. A lost speech companion now pauses the mic; its return resumes it.
it('a dropped speech companion pauses the open mic, and its return resumes listening with no press', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  expect(f.log).toHaveBeenLastCalledWith({ evt: 'mic.opened', why: 'streamer', persona: 'proof' });
  f.captures[0]!.onFinal?.('half a thought');
  f.controller.activityConnection(false, 'playback');
  expect(f.controller.current.micOn).toBe(true);
  expect(f.controller.current.waiting).toMatch(/voice/i);
  expect(f.stt.dispose).toHaveBeenCalled();
  expect(f.log).toHaveBeenLastCalledWith({ evt: 'speech.lost', why: 'playback', persona: 'proof' });
  await vi.advanceTimersByTimeAsync(5000);
  expect(f.converse).not.toHaveBeenCalled();
  const before = f.stt.start.mock.calls.length;
  f.controller.activityConnection(true);
  expect(f.log).toHaveBeenLastCalledWith({ evt: 'speech.back', why: 'returned', persona: 'proof', ms: 5000 });
  expect(f.controller.current.waiting).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.stt.start.mock.calls.length).toBe(before + 1);
  expect(f.controller.current.view.state).toBe('listening');
  f.captures.at(-1)!.onFinal?.('hello again');
  await vi.advanceTimersByTimeAsync(10); expect(f.converse).toHaveBeenCalledWith('hello again');
  expect(f.log.mock.calls.some(([line]) => line.evt === 'mic.closed')).toBe(false);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('a speech companion that does not come back turns the mic off once, with a plain message and mic.closed', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  f.controller.activityConnection(false, 'socket');
  await vi.advanceTimersByTimeAsync(SPEECH_RETURN_MS);
  expect(f.controller.current.micOn).toBe(false);
  expect(f.controller.current.view.error).toBe(SPEECH_LOST_MIC_OFF);
  expect(f.log).toHaveBeenLastCalledWith(expect.objectContaining({ evt: 'mic.closed', why: 'speech-lost', persona: 'proof' }));
  f.controller.activityConnection(true);
  expect(f.controller.current.micOn).toBe(false);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('never closes the mic without a mic.closed naming why, and logs the companion only on a real change', async () => {
  vi.useFakeTimers(); const f = fixture();
  f.controller.activityConnection(true); expect(f.log).not.toHaveBeenCalled();
  await f.controller.start(); await vi.advanceTimersByTimeAsync(1500);
  f.controller.stop();
  expect(f.log).toHaveBeenLastCalledWith({ evt: 'mic.closed', why: 'streamer', persona: 'proof', ms: 1500 });
  f.controller.stop(); expect(f.log.mock.calls.filter(([l]) => l.evt === 'mic.closed')).toHaveLength(1);
  await f.controller.start();
  f.controller.updateVoice({ mode: 'off', changing: false, error: null, replies: [], library: true });
  expect(f.log).toHaveBeenLastCalledWith(expect.objectContaining({ evt: 'mic.closed', why: 'voice-off' }));
  f.controller.updateVoice({ mode: 'on', changing: false, error: null, replies: [], library: true });
  await f.controller.start(); f.captures.at(-1)!.onError?.('Recognition is behind; restart the microphone');
  expect(f.log).toHaveBeenLastCalledWith(expect.objectContaining({ evt: 'mic.closed', why: 'stt' }));
  await f.controller.start(); f.gate({ personaId: 'another' });
  expect(f.log).toHaveBeenLastCalledWith(expect.objectContaining({ evt: 'mic.closed', why: 'persona' }));
  f.controller.activityConnection(false, 'suspended'); f.controller.activityConnection(false, 'suspended');
  expect(f.log.mock.calls.filter(([l]) => l.evt === 'speech.lost')).toHaveLength(1);
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
// Ending the wait by Stop or by the timeout left the loop's input
// blocked, so after the companion returned a fresh Talk read "on" and never captured.
it.each([
  ['a manual Stop', (f: ReturnType<typeof fixture>) => { f.controller.stop(); return Promise.resolve(); }],
  ['the return timeout', () => vi.advanceTimersByTimeAsync(SPEECH_RETURN_MS)],
])('after %s during the wait, the companion returns and Talk captures again', async (_name, endWait) => {
  vi.useFakeTimers(); const f = fixture(); await f.controller.start();
  f.controller.activityConnection(false, 'playback');
  await endWait(f);
  expect(f.controller.current.micOn).toBe(false); expect(f.controller.current.waiting).toBeUndefined();
  f.controller.activityConnection(true);
  const before = f.stt.start.mock.calls.length;
  await f.controller.start();
  expect(f.controller.current.micOn).toBe(true);
  expect(f.stt.start.mock.calls.length).toBe(before + 1);
  expect(f.controller.current.view.state).toBe('listening');
  f.captures.at(-1)!.onFinal?.('still here');
  await vi.advanceTimersByTimeAsync(10); expect(f.converse).toHaveBeenCalledWith('still here');
  f.controller.dispose(); expect(vi.getTimerCount()).toBe(0);
});
