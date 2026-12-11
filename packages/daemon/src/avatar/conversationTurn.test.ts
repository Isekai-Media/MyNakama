/** A finished conversation turn is told to the memory journal (the second brain's analyst reads it). */
import { expect, it, vi } from 'vitest';
import { ConversationService } from './conversation.js';

it('reports each answered turn (what was said, what came back) through onTurn', async () => {
  const onTurn = vi.fn();
  const svc = new ConversationService({
    pool: { submit: async () => ({ ok: true, reply: 'Doing great, thanks!', ms: 5 }) } as never,
    speak: vi.fn(),
    thinking: vi.fn(),
    fillerAcks: () => false,
    onTurn,
  });
  await svc.converse('How are you?');
  expect(onTurn).toHaveBeenCalledWith({ user: 'How are you?', reply: 'Doing great, thanks!' });
});

it('a failed turn is not reported', async () => {
  const onTurn = vi.fn();
  const svc = new ConversationService({
    pool: { submit: async () => ({ ok: false, error: 'busy', ms: 5 }) } as never,
    speak: vi.fn(),
    thinking: vi.fn(),
    fillerAcks: () => false,
    onTurn,
  });
  await svc.converse('Hello?');
  expect(onTurn).not.toHaveBeenCalled();
});

// The web gate: the streamer's spoken turn tells the pool it began on the
// mic; the warm-up at On tells it nothing, so its session never opens the web.
it('the spoken turn is sent with the mic origin, and the warm-up with none', async () => {
  const submit = vi.fn(async (_role: string, _prompt: unknown, _opts?: { origin?: string }) => ({ ok: true, reply: 'Hi there!', ms: 5 }));
  const svc = new ConversationService({ pool: { submit } as never, speak: vi.fn(), thinking: vi.fn(), fillerAcks: () => false });
  await svc.converse('what is the weather in Lisbon');
  expect(submit.mock.calls.map((call) => call[2]?.origin)).toEqual(['streamer-voice']);
  submit.mockClear();
  await svc.warmUp({ greet: true }).catch(() => undefined);
  for (const call of submit.mock.calls) expect(call[2]?.origin).toBeUndefined();
});
