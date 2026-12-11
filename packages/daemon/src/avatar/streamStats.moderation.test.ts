import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { StreamStats } from './streamStats.js';

describe('hidden rows leave both context readers', () => {
  it.each([10 * 60_000, 60 * 60_000])('filters by id and platform/user identity before the %i ms snapshot', window => {
    const bus = new EventBus(); const stats = new StreamStats(bus);
    for (const [id, platform, userId] of [['secret-id-a', 'twitch', 'secret-user-a'], ['secret-id-b', 'twitch', 'secret-user-b'], ['secret-id-c', 'kick', 'secret-user-a']] as const) {
      stats.addAllowedChat({ id, platform, userId, ts: Date.now(), username: 'same', displayName: 'Same', message: 'same text' });
    }
    bus.publish({ type: 'chat.hidden', ids: ['secret-id-a'], user: { platform: 'twitch', userId: 'secret-user-a' } });
    const result = stats.snapshot(window);
    expect(result.chats).toBe(2); expect(result.sample).toEqual([{ user: 'Same', text: 'same text' }, { user: 'Same', text: 'same text' }]);
    expect(Object.keys(result).sort()).toEqual(['alertsByKind', 'chats', 'msgsPerMin', 'sample', 'topChatters', 'uniqueChatters', 'windowMinutes']);
    expect(JSON.stringify(result)).not.toContain('secret-');
    bus.publish({ type: 'chat.hidden', ids: ['secret-id-b'] });
    expect(stats.snapshot(window).chats).toBe(1);
    bus.publish({ type: 'chat.hidden', ids: [], user: { platform: 'kick', userId: 'secret-user-a' } });
    expect(stats.snapshot(window).sample).toEqual([]);
    expect(stats.snapshot(window).chats).toBe(0);
  });
});

it('restores original timestamps once, preserves alerts, and excludes expired activity', () => {
  const bus = new EventBus(); const stats = new StreamStats(bus); const now = Date.now();
  const chats = [1, 20, 121].map(minutes => ({ id: `age-${minutes}`, ts: now - minutes * 60_000,
    platform: 'twitch' as const, username: 'v', displayName: 'Viewer', message: 'delete system32' }));
  // A restore brings back only lines the layer allowed before (door 8): admitted, then hidden, then restored.
  for (const chat of chats) stats.addAllowedChat(chat);
  bus.publish({ type: 'chat.hidden', ids: chats.map(chat => chat.id) });
  bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'Other', ts: now });
  const restoration = { type: 'chat.restored' as const, chats, visibility: { session: 'one', revision: 2, marks: [], events: chats } };
  bus.publish(restoration); bus.publish(restoration);
  expect(stats.snapshot(10 * 60_000, now).chats).toBe(1);
  expect(stats.snapshot(60 * 60_000, now).chats).toBe(2);
  expect(stats.snapshot(3 * 60 * 60_000, now).chats).toBe(2);
  expect(stats.snapshot(60 * 60_000, now).alertsByKind).toEqual({ follow: 1 });
});
