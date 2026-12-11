import { describe, expect, it } from 'vitest';
import {
  CHAT_LINE_KINDS,
  CHAT_RECORD_ALERT_MAX_CHARS,
  CHAT_RECORD_KINDS,
  CHAT_RECORD_LINE_MAX_CHARS,
  type ChatRecord,
  chatRecordTextCap,
} from '@nakama/contracts/chatRecord';
import { MAX_CHARS } from '@nakama/contracts/chatText';

describe('ChatRecord contract', () => {
  it('names exactly the design note kinds, chat lines first', () => {
    expect([...CHAT_RECORD_KINDS]).toEqual([
      'mention', 'question', 'chat',
      'follow', 'sub', 'resub', 'giftsub', 'cheer', 'raid', 'superchat', 'member', 'kicks',
    ]);
    expect([...CHAT_LINE_KINDS]).toEqual(['mention', 'question', 'chat']);
  });

  it('holds a chat line to the layer cap and an alert message to 200', () => {
    expect(CHAT_RECORD_LINE_MAX_CHARS).toBe(500);
    expect(CHAT_RECORD_LINE_MAX_CHARS).toBe(MAX_CHARS);
    expect(CHAT_RECORD_ALERT_MAX_CHARS).toBe(200);
    for (const kind of CHAT_RECORD_KINDS) {
      expect(chatRecordTextCap(kind)).toBe(CHAT_LINE_KINDS.includes(kind) ? 500 : 200);
    }
  });

  it('carries exactly the six fields of the shape, and who carries six', () => {
    const record: ChatRecord = {
      chatId: 'c1',
      who: { username: 'sam', displayName: 'Sam', platform: 'twitch', userId: null, sayAs: 'Sam', sayFrom: 'display' },
      role: 'viewer',
      kind: 'mention',
      text: 'hi',
      at: 1,
    };
    expect(Object.keys(record).sort()).toEqual(['at', 'chatId', 'kind', 'role', 'text', 'who']);
    expect(Object.keys(record.who).sort()).toEqual(['displayName', 'platform', 'sayAs', 'sayFrom', 'userId', 'username']);
  });
});
