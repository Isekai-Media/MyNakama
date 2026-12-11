import { beforeEach, expect, it } from 'vitest';
import { useReplies } from './replies.ts';

beforeEach(() => useReplies.setState(useReplies.getInitialState()));

it('a skip or failure that withheld a drafted reply keeps the words a post would have carried (slice D)', () => {
  useReplies.getState().setAll([
    { type: 'reply.skipped', personaId: 'p', chatId: 'a', reason: 'voice_only', ts: 1, unposted: { text: 'said aloud' } },
    { type: 'reply.failed', personaId: 'p', chatId: 'b', reason: 'sb_not_connected', ts: 2, unposted: { text: 'not posted' } },
    { type: 'reply.skipped', personaId: 'p', chatId: 'c', reason: 'held_for_review', ts: 3 },
  ]);
  const { byChatId } = useReplies.getState();
  expect(byChatId.a?.[0]).toMatchObject({ status: 'skipped', text: 'said aloud' });
  expect(byChatId.b?.[0]).toMatchObject({ status: 'failed', text: 'not posted' });
  expect(byChatId.c?.[0]?.text).toBeUndefined();
});

// Fix round (review finding 5): a history read that lands after a live event must not erase it.
it('a history read keeps a live reply that arrived after it was fetched, and the more final status wins', () => {
  const s = useReplies.getState();
  s.push({ type: 'reply.working', personaId: 'p', chatId: 'live', trigger: 'mention', ts: 5 } as never);
  s.push({ type: 'reply.sent', personaId: 'p', chatId: 'done', text: 'hi', action: 'Reply', ts: 6 } as never);
  s.setAll([
    { type: 'reply.working', personaId: 'p', chatId: 'done', trigger: 'mention', ts: 1 } as never,
    { type: 'reply.skipped', personaId: 'p', chatId: 'old', reason: 'decoder_skip', ts: 2 },
  ]);
  const { byChatId } = useReplies.getState();
  expect(byChatId.live?.[0]?.status).toBe('working');
  expect(byChatId.done?.[0]?.status).toBe('sent');
  expect(byChatId.old?.[0]?.status).toBe('skipped');
});
