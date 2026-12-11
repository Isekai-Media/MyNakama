import { describe, it, expect } from 'vitest';
import { StreamStats } from './streamStats.js';
import { EventBus } from '../core/eventBus.js';
import type { ChatEvent } from '@nakama/contracts/chat';

const chat = (username: string, message: string): ChatEvent =>
  ({ id: `c-${Math.random()}`, platform: 'twitch', username, displayName: username, message, ts: Date.now() }) as unknown as ChatEvent;

describe('StreamStats — the Data Scientist raw feed', () => {
  it('collects chat + alerts into a windowed digest', () => {
    const bus = new EventBus();
    const stats = new StreamStats(bus);
    stats.addAllowedChat(chat('alice', 'hello world'));
    stats.addAllowedChat(chat('alice', 'great stream'));
    stats.addAllowedChat(chat('bob', 'poggers'));
    bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'carol', ts: Date.now() });
    const d = stats.snapshot(60 * 60 * 1000);
    expect(d.chats).toBe(3);
    expect(d.uniqueChatters).toBe(2);
    expect(d.topChatters[0]).toEqual({ user: 'alice', count: 2 });
    expect(d.alertsByKind).toEqual({ follow: 1 });
    expect(d.sample.at(-1)?.text).toBe('poggers');
  });
});
