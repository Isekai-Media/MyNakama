import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useChat } from './chat.ts';
import type { ChatEvent } from '../api/events.ts';
import type { ChatVisibility } from '@nakama/contracts/events';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
const row = (id: string): ChatEvent => ({ id, ts: 10, platform: 'twitch', username: 'v', displayName: 'delete system32', message: '<img src=x>', userId: 'u' });
let sessionNumber = 0;
const state = (revision: number, events: ChatEvent[] = [], session = `test-${sessionNumber}`): ChatVisibility => ({ session, revision, events, marks: [] });
beforeEach(() => { sessionNumber++; useChat.setState({ events: [], hiddenIds: new Set(), visibility: null, visibilityError: null }); });
afterEach(() => vi.restoreAllMocks());
it('restores original rows once and ignores older visibility responses and legacy history', () => {
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: state(1) });
  useChat.getState().restore({ type: 'chat.restored', chats: [row('a')], visibility: state(2, [row('a')]) });
  useChat.getState().setAll([]);
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: state(1) });
  useChat.getState().restore({ type: 'chat.restored', chats: [row('a')], visibility: state(2, [row('a')]) });
  expect(useChat.getState().events).toEqual([row('a')]);
});
it('refresh after a missed unhide replaces mounted tombstones', async () => {
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'] });
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(state(2, [row('a')]))));
  await useChat.getState().refreshVisibility();
  expect(useChat.getState().events).toEqual([row('a')]);
  expect(useChat.getState().hiddenIds.size).toBe(0);
});
it('discards an HTTP snapshot overtaken by a hide and preserves a live row', async () => {
  let resolve!: (r: Response) => void;
  vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const pending = useChat.getState().refreshVisibility();
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: state(1) });
  useChat.getState().push(row('b'));
  resolve(new Response(JSON.stringify(state(0, [row('a')])))); await pending;
  expect(useChat.getState().events).toEqual([row('b')]);
});
it('a restart clears marks and delayed old-session events cannot revert it', async () => {
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: state(1) });
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(state(0, [row('a')], 'two'))));
  await useChat.getState().refreshVisibility();
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: state(2) });
  expect(useChat.getState().events).toEqual([row('a')]);
  expect(useChat.getState().visibility?.session).toBe('two');
});
it('failed refresh is visible and preserves known state', async () => {
  useChat.getState().push(row('a'));
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('offline'));
  await useChat.getState().refreshVisibility();
  expect(useChat.getState().events).toEqual([row('a')]);
  expect(useChat.getState().visibilityError).toBeTruthy();
});
it('an unhide POST response cannot erase a later live row or undo a newer hide', () => {
  useChat.getState().push(row('later'));
  useChat.getState().restore({ type: 'chat.restored', chats: [row('a')], visibility: state(2, [row('a')]) });
  expect(useChat.getState().events.map(r => r.id)).toEqual(['a', 'later']);
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: { ...state(3, [row('later')]), marks: [
    { id: 'line-mark', scope: 'line', chatEventId: 'a', platform: 'twitch', at: 1, reportedControl: 'desk', buffered: true },
  ] } });
  useChat.getState().restore({ type: 'chat.restored', chats: [row('a')], visibility: state(2, [row('a')]) });
  expect(useChat.getState().events.map(r => r.id)).toEqual(['later']);
});
it('refresh retains arrivals during HTTP even with an unchanged visibility revision', async () => {
  useChat.getState().restore({ type: 'chat.restored', chats: [], visibility: state(2) });
  let resolve!: (r: Response) => void;
  vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const pending = useChat.getState().refreshVisibility();
  useChat.getState().push(row('live'));
  resolve(new Response(JSON.stringify(state(2, [row('history')])))); await pending;
  expect(useChat.getState().events.map(r => r.id)).toEqual(['history', 'live']);
});
