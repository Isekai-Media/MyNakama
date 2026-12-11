/** The Streamer tab's chat proof: the last real chat line since the tab opened, or a plain invitation. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ status: null as any, effects: [] as Array<() => unknown>, ref: { current: 1234 }, chat: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: () => [h.status, vi.fn()],
  useRef: () => h.ref,
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../api/streamerSetup.ts', () => ({ getChatStatus: h.chat }));
import { CHAT_CHECK_INVITE, ChatProof } from './ChatProof.tsx';

function texts(node: any): string[] {
  if (Array.isArray(node)) return node.flatMap(texts);
  if (typeof node === 'string') return [node];
  if (!node || typeof node !== 'object') return [];
  return texts(node.props?.children);
}
const shown = () => texts(ChatProof() as ReactElement).join('');

beforeEach(() => { h.effects = []; h.status = null; h.chat.mockReset().mockResolvedValue({ state: 'connected', problem: null, port: 8080, heard: null }); });

it('with no line yet, it invites a check in plain words', () => {
  expect(CHAT_CHECK_INVITE).toBe('Say hi in your chat to check.');
  expect(shown()).toBe(CHAT_CHECK_INVITE);
});

it('a real line since the tab opened is the proof', () => {
  h.status = { state: 'connected', problem: null, port: 8080, heard: { name: 'Mo', text: 'hello', at: 2000 } };
  expect(shown()).toBe('Got it: Mo said "hello".');
});

it('asks only for lines since the tab opened, and stops asking when it closes', async () => {
  vi.useFakeTimers();
  try {
    ChatProof();
    const stop = h.effects[0]!() as () => void;
    expect(h.chat).toHaveBeenCalledWith(1234);
    stop();
    const calls = h.chat.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.chat.mock.calls.length).toBe(calls);
  } finally {
    vi.useRealTimers();
  }
});
