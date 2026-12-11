/**
 * messageIdDedupe - a Streamer.bot 1.0.5+ chat message is stored once, keyed by its own id.
 *
 * N1 pin 3, each on its assertion: `parser.ts:57` looks for
 * the id only in `msgId`/`id`, on `data.message` and on `data`. The 1.0.5+ Twitch ChatMessage
 * carries it as `data.messageId`, so the parser mints a random UUID on every parse. ChatStore
 * dedupes by `event.id` (`stream/chat/store.ts`), so the same message pushed twice is stored twice.
 *
 * `eventId`: the brief named it as a candidate key, but the 1.0.7 Twitch.ChatMessage schema has
 * no `eventId` field (schema `additionalProperties: false`, fetched 2026-09-23). So this pin
 * keys on `messageId` only.
 *
 * FIXTURES ARE DOC-SHAPED, TO BE REPLACED BY THE OWNER'S FIRST LIVE CAPTURE (Streamer.bot 1.0.7).
 * Sources, fetched raw on 2026-09-23:
 *   - `data`, from the TwitchMessageEvent JSON schema on
 *     https://docs.streamer.bot/api/websocket/events/twitch/chat-message
 *   - frame envelope `{ timeStamp, event: { source, type }, data }`:
 *     https://raw.githubusercontent.com/Streamerbot/docs/main/streamerbot/3.api/4.websocket/0.guide/3.events.md
 *
 * Every value is a placeholder: no real name, channel or id.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseChatEvent } from './parser.js';
import type { SbEventMessage } from './types.js';
import { ChatStore } from '../chat/store.js';

vi.mock('../../core/logger.js', () => ({
  logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} },
}));

const MESSAGE_ID = '00000000-0000-4000-8000-000000000001';

/** A Streamer.bot 1.0.5+ Twitch ChatMessage, doc-shaped. */
function twitchChatMessage(): SbEventMessage {
  return {
    timeStamp: '2026-01-01T00:00:00.0000000+00:00',
    event: { source: 'Twitch', type: 'ChatMessage' },
    data: {
      user: {
        id: '000000001',
        login: 'placeholder_viewer',
        name: 'PlaceholderViewer',
        type: 'twitch',
        role: 1,
        badges: [],
        color: '#000000',
        subscribed: false,
        subscriptionTier: null,
        monthsSubscribed: 0,
      },
      messageId: MESSAGE_ID,
      meta: {},
      anonymous: false,
      text: 'placeholder chat line',
      emotes: [],
      parts: [],
      isReply: false,
      reply: null,
      sharedChatSource: null,
      broadcaster: { id: '000000002', login: 'placeholder_channel', name: 'PlaceholderChannel', type: 'twitch' },
      isInSharedChat: false,
      isSharedChatHost: false,
      isFromSharedChatGuest: false,
      createdAt: '2026-01-01T00:00:00Z',
      isTest: false,
    },
  };
}

function newStore(): ChatStore {
  return new ChatStore({ sessionsDir: 'unused-by-this-pin' });
}

describe('1.0.5+ Twitch ChatMessage - deduped by its own messageId (RED)', () => {
  it('parses the message (GREEN, must stay green)', () => {
    expect(parseChatEvent(twitchChatMessage())?.message).toBe('placeholder chat line');
  });

  it('keys the ChatEvent on data.messageId', () => {
    const ev = parseChatEvent(twitchChatMessage());
    expect(ev?.msgId).toBe(MESSAGE_ID);
    expect(ev?.id).toBe(MESSAGE_ID);
  });

  it('stores the same message pushed twice once', () => {
    const store = newStore();
    const first = parseChatEvent(twitchChatMessage());
    const second = parseChatEvent(twitchChatMessage());
    store.push(first!);
    store.push(second!);
    expect(store.size()).toBe(1);
  });
});
