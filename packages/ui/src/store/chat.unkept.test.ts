/** A hide or unhide that could not be kept anywhere (`persisted: false`) is held for the desk to say (memory slice E;
 *  the open item from the live proof). It is in force now, and the streamer is told it will not survive a restart. */
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { HIDE_NOT_KEPT, UNHIDE_NOT_KEPT, useChat } from './chat.ts';

const visibility = (revision: number) => ({ session: 's', revision, marks: [], events: [] });
beforeEach(() => { useChat.setState({ unkept: null, visibility: null, hiddenIds: new Set(), events: [] }); });

it('a kept hide says nothing', () => {
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: visibility(1) });
  expect(useChat.getState().unkept).toBeNull();
});

it('a hide that could not be kept is held in plain words', () => {
  useChat.getState().hide({ type: 'chat.hidden', ids: ['a'], visibility: visibility(2), persisted: false });
  expect(useChat.getState().unkept).toBe(HIDE_NOT_KEPT);
  expect(HIDE_NOT_KEPT).toMatch(/restart/);
});

it('an unhide that could not be kept is held too, and a later kept change does not take the warning away', () => {
  useChat.getState().restore({ type: 'chat.restored', chats: [], visibility: visibility(3), persisted: false });
  expect(useChat.getState().unkept).toBe(UNHIDE_NOT_KEPT);
  useChat.getState().hide({ type: 'chat.hidden', ids: ['b'], visibility: visibility(4) });
  expect(useChat.getState().unkept).toBe(UNHIDE_NOT_KEPT);
});
