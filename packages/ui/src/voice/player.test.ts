import { afterEach, expect, it, vi } from 'vitest';
import { ListenPlayer } from './player.ts';
import type { SpeakCallbacks } from '../avatar/speech/voice.ts';

afterEach(() => vi.useRealTimers());
function fixture(prepare = async () => {}) {
  let callbacks: SpeakCallbacks | undefined, finish: (() => void) | undefined;
  const socket = { readyState: 1, onopen: null as any, onclose: null as any, onerror: null as any, onmessage: null as any, send: vi.fn(), close: vi.fn() };
  const voice = { id: 'fake', isAvailable: () => true, speak: vi.fn((_t, _p, cb) => { callbacks = cb; return new Promise<void>(r => { finish = r; }); }), cancel: vi.fn(), dispose: vi.fn() };
  const state = vi.fn();
  const activity = vi.fn();
  const player = new ListenPlayer({ voice, socket: () => socket as unknown as WebSocket, prepare, onState: state, onActivity: activity });
  const message = (value: object) => socket.onmessage({ data: JSON.stringify(value) });
  return { player, socket, voice, state, activity, message, callbacks: () => callbacks!, finish: () => finish?.() };
}
it('reports every say before audio ownership filtering and disconnects the activity source on loss', async () => {
  vi.useFakeTimers();
  const f = fixture(); await f.player.start(); f.socket.onopen();
  f.message({ cmd: 'say', text: 'Viewer alert', audioOwner: false, sayId: 'obs' });
  expect(f.activity).toHaveBeenLastCalledWith('say');
  expect(f.voice.speak).not.toHaveBeenCalled();
  f.message({ cmd: 'silence' }); expect(f.activity).toHaveBeenLastCalledWith('silence');
  f.socket.onclose(); expect(f.activity).toHaveBeenLastCalledWith('disconnected');
  f.player.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('plays only an elected say, forwards actual phrases, completes once and ignores duplicate delivery', async () => {
  const f = fixture(); await f.player.start(); f.socket.onopen();
  f.message({ cmd: 'say', text: 'Visual.', sayId: 'v1', audioOwner: false });
  expect(f.voice.speak).not.toHaveBeenCalled();
  f.message({ cmd: 'say', text: 'Hello.', sayId: 's1', audioOwner: true });
  f.callbacks().onPhrase?.({ index: 0, text: 'Hello.', startedAt: 10 });
  f.finish(); await Promise.resolve(); await Promise.resolve();
  f.message({ cmd: 'say', text: 'Hello.', sayId: 's1', audioOwner: true });
  expect(f.voice.speak).toHaveBeenCalledTimes(1);
  expect(f.socket.send.mock.calls.map(([s]) => JSON.parse(s).evt)).toEqual(['sayPhrase', 'sayDone']);
  f.player.dispose(); expect(f.voice.dispose).toHaveBeenCalled();
});
it('silence and disposal invalidate late phrase reports and own every reconnect timer', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.player.start(); f.socket.onopen();
  f.message({ cmd: 'say', text: 'Hello.', sayId: 's1', audioOwner: true });
  const stale = f.callbacks(); f.message({ cmd: 'silence' });
  stale.onPhrase?.({ index: 0, text: 'Hello.', startedAt: 10 });
  expect(f.socket.send).not.toHaveBeenCalled();
  f.socket.onclose(); f.player.dispose();
  expect(vi.getTimerCount()).toBe(0); expect(f.voice.cancel).toHaveBeenCalled();
});
it('does not register a renderer when autoplay readiness fails', async () => {
  vi.useFakeTimers(); const f = fixture(async () => { throw new Error('Audio is suspended'); });
  await f.player.start();
  expect(f.socket.onmessage).toBeNull();
  expect(f.state).toHaveBeenLastCalledWith({ connected: false, error: 'Audio is suspended', why: 'audio' });
  f.player.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('a connection that never opens times out, and disposal cancels its retry', async () => {
  vi.useFakeTimers(); const f = fixture(); await f.player.start();
  await vi.advanceTimersByTimeAsync(8000);
  expect(f.state).toHaveBeenLastCalledWith({ connected: false, error: 'Voice connection timed out', why: 'timeout' });
  expect(f.socket.close).toHaveBeenCalled();
  f.player.dispose(); expect(vi.getTimerCount()).toBe(0);
});
it('names why it left: a failed line is "playback", a closed socket is "socket", each the state the mic reads', async () => {
  vi.useFakeTimers();
  const f = fixture(); await f.player.start(); f.socket.onopen();
  f.voice.speak.mockImplementationOnce(() => Promise.reject(new Error('surrogates not allowed')));
  f.message({ cmd: 'say', text: 'Send “quest”.', sayId: 's1', audioOwner: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.state).toHaveBeenLastCalledWith(expect.objectContaining({ connected: false, why: 'playback' }));
  await vi.advanceTimersByTimeAsync(5000); f.socket.onopen();
  expect(f.state).toHaveBeenLastCalledWith({ connected: true, error: null });
  f.socket.onclose();
  expect(f.state).toHaveBeenLastCalledWith(expect.objectContaining({ connected: false, why: 'socket' }));
  f.player.dispose(); expect(vi.getTimerCount()).toBe(0);
});
