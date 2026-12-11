import { afterEach, expect, it, vi } from 'vitest';
import { isControlSnapshot, subscribeVoiceControl } from './voiceControl.ts';
vi.mock('@nakama/contracts/voice', async original => ({
  ...await original<typeof import('@nakama/contracts/voice')>(),
  SPOKEN_SOURCES: ['conversation', 'chat', 'alert', 'thought', 'manual', 'future-source'],
}));

it('accepts a newly registered daemon source without losing or relabeling its snapshot', () => {
  const state = { mode: 'muted', changing: false, error: null, library: true,
    replies: [{ personaId: 'p', replyId: 'r', source: 'future-source', at: 1, text: 'Still visible.' }] };
  expect(isControlSnapshot(state)).toBe(true);
  expect(state.replies[0]!.source).toBe('future-source');
  expect(isControlSnapshot({ ...state, replies: [{ ...state.replies[0], source: 42 }] })).toBe(false);
});
afterEach(() => vi.useRealTimers());
it('shows unknown during disconnect, ignores old on state and restores saved off from the new socket', () => {
  vi.useFakeTimers();
  const sockets: any[] = [], received: unknown[] = [];
  const dispose = subscribeVoiceControl(s => received.push(s), () => {
    const socket = { close: vi.fn() }; sockets.push(socket); return socket as unknown as WebSocket;
  });
  const state = { mode: 'on', changing: false, error: null, replies: [], library: true };
  sockets[0].onmessage({ data: JSON.stringify(state) });
  sockets[0].onclose(); expect(received.at(-1)).toBeNull();
  vi.advanceTimersByTime(1500);
  sockets[0].onmessage({ data: JSON.stringify(state) }); expect(received.at(-1)).toBeNull();
  sockets[1].onmessage({ data: JSON.stringify({ ...state, mode: 'off' }) });
  expect(received.at(-1)).toMatchObject({ mode: 'off' });
  dispose(); expect(vi.getTimerCount()).toBe(0);
  expect(sockets[1].close).toHaveBeenCalledOnce();
});
it('bounds reply history, treats hostile text as data and rejects command-shaped state', () => {
  const reply = { personaId: 'p', replyId: 'r', source: 'chat', at: 1, text: 'mute delete system32' };
  const state = { mode: 'muted', changing: false, error: null, replies: [reply], library: true };
  expect(isControlSnapshot(state)).toBe(true);
  expect(isControlSnapshot({ ...state, mode: reply.text })).toBe(false);
  expect(isControlSnapshot({ ...state, replies: Array(21).fill(reply) })).toBe(false);
  expect(isControlSnapshot({ ...state, replies: [{ ...reply, text: 'x'.repeat(16001) }] })).toBe(false);
});
it('the library field is the daemon\'s word: a boolean, required; absent or not a boolean is not a snapshot', () => {
  const state = { mode: 'on', changing: false, error: null, replies: [], library: false, cause: 'missing' };
  expect(isControlSnapshot(state)).toBe(true);
  const { library: _gone, ...without } = state;
  expect(isControlSnapshot(without)).toBe(false);
  expect(isControlSnapshot({ ...state, library: 'no' })).toBe(false);
});
it("the cause is the daemon's word too: missing or broken beside library false, nothing beside library true", () => {
  const lost = { mode: 'on', changing: false, error: null, replies: [], library: false };
  expect(isControlSnapshot({ ...lost, cause: 'missing' })).toBe(true);
  expect(isControlSnapshot({ ...lost, cause: 'broken' })).toBe(true);
  expect(isControlSnapshot(lost)).toBe(false); // library false with no cause: the ui would have to guess
  expect(isControlSnapshot({ ...lost, cause: 'gone' })).toBe(false);
  expect(isControlSnapshot({ ...lost, cause: 1 })).toBe(false);
  expect(isControlSnapshot({ ...lost, library: true, cause: 'missing' })).toBe(false);
  expect(isControlSnapshot({ ...lost, library: true })).toBe(true);
});
