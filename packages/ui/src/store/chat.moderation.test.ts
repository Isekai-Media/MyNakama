import { beforeEach, expect, it } from 'vitest';
import { useChat } from './chat.ts';
import type { ChatEvent } from '../api/events.ts';
const line = (id: string, userId = 'u1', platform: ChatEvent['platform'] = 'twitch'): ChatEvent => ({ id, userId, platform, ts: 1, username: 'same', displayName: 'Same', message: 'same' });
beforeEach(() => useChat.setState(useChat.getInitialState()));
it('removes hidden ids from the shared store and refuses resurrection by late history or a duplicate socket row', () => {
  const a = line('a'); const b = line('b');
  useChat.getState().setAll([a, b]);
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'] });
  useChat.getState().setAll([a, b]); useChat.getState().push(a);
  expect(useChat.getState().events).toEqual([b]);
});
it('removes matching platform/user rows without confusing identical display names and allows new ids after a daemon restart', () => {
  useChat.getState().setAll([line('a'), line('b', 'u2'), line('c', 'u1', 'kick')]);
  useChat.getState().hide({ type: 'chat.hidden', ids: [], user: { platform: 'twitch', userId: 'u1' } });
  expect(useChat.getState().events.map(e => e.id)).toEqual(['b', 'c']);
  useChat.getState().push(line('new-daemon-id'));
  expect(useChat.getState().events.at(-1)?.id).toBe('new-daemon-id');
});
