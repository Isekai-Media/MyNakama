import { afterEach, expect, it, vi } from 'vitest';
import { isOutputSnapshot, subscribeVoiceOutput } from './voiceOutput.ts';
afterEach(() => vi.useRealTimers());
it('drops stale connections, clears unknown state on disconnect and owns reconnect/deadline timers', () => {
  vi.useFakeTimers();
  const sockets: any[] = [], received: unknown[] = [];
  const dispose = subscribeVoiceOutput(value => received.push(value), () => {
    const socket = { close: vi.fn() }; sockets.push(socket); return socket as any;
  });
  const state = { choice: 'here', owner: null, recipients: [], fallback: true };
  sockets[0].onmessage({ data: JSON.stringify(state) });
  expect(received).toEqual([state]); expect(vi.getTimerCount()).toBe(0);
  sockets[0].onclose(); expect(received.at(-1)).toBeNull();
  vi.advanceTimersByTime(1500); expect(sockets).toHaveLength(2);
  sockets[0].onmessage({ data: JSON.stringify(state) }); expect(received.at(-1)).toBeNull();
  sockets[1].onmessage({ data: JSON.stringify({ ...state, choice: 'obs' }) });
  expect(received.at(-1)).toMatchObject({ choice: 'obs' });
  dispose(); expect(vi.getTimerCount()).toBe(0); expect(sockets[1].close).toHaveBeenCalledOnce();
});
it('does not accept malformed output claims', () => {
  expect(isOutputSnapshot({ choice: 'mute', owner: null, recipients: [], fallback: true })).toBe(false);
  expect(isOutputSnapshot({ choice: 'here', owner: null, recipients: ['listen'], fallback: false })).toBe(false);
});
