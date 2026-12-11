/**
 * Nothing is dropped silently at the store (chat never drops, items a and b): a duplicate of a hidden line logs as
 * the visible ring's does, and a line refused before the store (the chat module off) writes one line. Never the words.
 */
import { beforeEach, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { ChatStore } from './store.js';
import type { ChatEvent } from './types.js';

const line = (id: string, username = 'maple'): ChatEvent => ({ id, ts: 1, platform: 'twitch', username, userId: `u-${username}`, displayName: username, message: 'secret words' });
beforeEach(() => { for (const fn of Object.values(log)) fn.mockClear(); });

it('a duplicate within the held ring is dropped with one log line', async () => {
  const store = new ChatStore();
  store.push(line('c-0', 'oak'));
  await store.hide('c-0', 'user');
  expect(store.push(line('c-1', 'oak'))).toBe(true);
  log.warn.mockClear();
  expect(store.push(line('c-1', 'oak'))).toBe(false);
  expect(log.warn).toHaveBeenCalledTimes(1);
  expect(log.warn.mock.calls[0]![0]).toMatchObject({ id: 'c-1', platform: 'twitch', held: true });
  expect(JSON.stringify(log.warn.mock.calls)).not.toContain('secret words');
});

it('a line refused before the store writes one line with the reason, never the words', () => {
  const store = new ChatStore();
  store.refused(line('c-9'), 'chat-module-off');
  expect(log.info).toHaveBeenCalledTimes(1);
  expect(log.info.mock.calls[0]![0]).toMatchObject({ evt: 'chat.dropped', why: 'chat-module-off', id: 'c-9', platform: 'twitch' });
  expect(JSON.stringify(log.info.mock.calls)).not.toContain('secret words');
  expect(store.recent()).toEqual([]);
});
