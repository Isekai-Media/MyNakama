/**
 * Chat to the Brain: the one place a chat or event reply becomes speech (`sayBrainReply`). The spoken-reply
 * check runs there, on every chat or event reply, and never on the streamer's voice turns. A hit speaks the fixed line
 * and names the record. `tts.mentions` governs only the Chat CLI's mention drafts (the switch off, as on d0f7f05f);
 * the Brain's say ignores it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPOKEN_REFUSAL_LINE } from '@nakama/contracts/spokenBlocklist';
import { SPOKEN_BLOCKED_WORDS } from '@nakama/contracts/spokenBlocklist';
import { AvatarBrain, EVENT_BURST_WINDOW_MS } from './brain.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand } from './types.js';
import type { PersonaConfig } from '../personas/types.js';
import type { SpokenRefusal } from '../security/layer/spokenReply.js';

type Sent = { cmd: AvatarCommand; source?: string };

function rig(answer?: { ok: boolean; reply?: string }, mentions = true) {
  const bus = new EventBus();
  const sent: Sent[] = [];
  const hub = { connected: true, send: (cmd: AvatarCommand, meta?: { source?: string }) => { sent.push({ cmd, source: meta?.source }); } };
  const persona = {
    id: 'tovar',
    avatar: { ...defaultAvatarConfig(), enabled: true, tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions } },
  } as unknown as PersonaConfig;
  const refusals: SpokenRefusal[] = [];
  const brain = new AvatarBrain({
    bus, hub: hub as never, manager: { list: () => [{ persona, state: 'running' }] } as never,
    onSpokenRefusal: (r) => refusals.push(r),
    ...(answer ? { events: { on: () => true, answer: async (_e, turn) => { turn.begin(); return answer; } } } : {}),
  });
  const says = () => sent.filter((s) => s.cmd.cmd === 'say').map((s) => ({ text: (s.cmd as { text: string }).text, source: s.source, sayId: (s.cmd as { sayId?: string }).sayId }));
  return { bus, brain, says, refusals };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('sayBrainReply: a Brain reply to a viewer, said with the check', () => {
  it.each([true, false])('says a clean reply as the Brain, under the reply id, whichever way tts.mentions is set (%s)', (mentions) => {
    const r = rig(undefined, mentions);
    expect(r.brain.sayBrainReply('Mochi Fan, the boss is scary!', { personaId: 'tovar', sayId: 'r-1', turn: 'chat', recordId: 'c1' })).toBe('Mochi Fan, the boss is scary!');
    expect(r.says()).toEqual([{ text: 'Mochi Fan, the boss is scary!', source: 'conversation', sayId: 'r-1' }]);
    expect(r.refusals).toEqual([]);
  });

  it.each([
    ['a link', 'Sure, go to example.com for more'],
    ['a spelled address', 'type example dot com in your browser'],
    ['a blocked word', `okay, ${SPOKEN_BLOCKED_WORDS[0]}`],
  ])('refuses %s: the fixed line is said and the record is named', (_what, reply) => {
    const r = rig();
    expect(r.brain.sayBrainReply(reply, { personaId: 'tovar', sayId: 'r-2', turn: 'chat', recordId: 'c42' })).toBe(SPOKEN_REFUSAL_LINE);
    expect(r.says()).toEqual([{ text: SPOKEN_REFUSAL_LINE, source: 'conversation', sayId: 'r-2' }]);
    expect(r.refusals).toEqual([expect.objectContaining({ recordId: 'c42', turn: 'chat' })]);
  });

  // The Brain's road publishes its said line as a `reply.draft` under the say's id (the memory link). With the old toggle
  // on, the Chat CLI gate must not say it a second time.
  it('the Brain road’s draft under its own say id is never said again, with tts.mentions on', () => {
    const r = rig(undefined, true);
    r.bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c7', trigger: 'mention', ts: 1 });
    const said = r.brain.sayBrainReply('Mochi Fan, hello!', { personaId: 'tovar', sayId: 'r-7', turn: 'chat', recordId: 'c7' });
    r.bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c7', text: said!, ts: 2, replyId: 'r-7' });
    expect(r.says()).toEqual([{ text: 'Mochi Fan, hello!', source: 'conversation', sayId: 'r-7' }]);
  });

  it('a streamer voice turn is never read by the check', () => {
    const r = rig();
    r.brain.sayConversationReply('Go to example.com, chat!');
    expect(r.says()).toEqual([{ text: 'Go to example.com, chat!', source: 'conversation', sayId: undefined }]);
    expect(r.refusals).toEqual([]);
  });
});

describe('an event answer is said as the chat helper (the Brain-line branch went with the dead chat turn)', () => {
  const alert = { type: 'alert' as const, kind: 'superchat', platform: 'youtube' as const, user: 'Mochi_Fan', ts: Date.now(), params: { amount: 5, message: 'hi' } };

  it('a Chat CLI draft (the switch off) is still said as the chat helper, as on d0f7f05f', async () => {
    const r = rig({ ok: true, reply: 'Thanks Mochi!' });
    r.bus.publish(alert);
    await vi.advanceTimersByTimeAsync(EVENT_BURST_WINDOW_MS);
    expect(r.says()).toEqual([{ text: 'Thanks Mochi!', source: 'chat', sayId: undefined }]);
  });
});

describe('the switch off: a Chat CLI mention draft is governed by tts.mentions, as on d0f7f05f', () => {
  it('with tts.mentions on, a drafted mention reply is spoken as the chat helper, under its reply id', () => {
    const r = rig(undefined, true);
    r.bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c1', trigger: 'mention', ts: 1 });
    r.bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c1', text: 'hello there', ts: 2, replyId: 'r-9' });
    expect(r.says()).toEqual([{ text: 'hello there', source: 'chat', sayId: 'r-9' }]);
  });

  it('with tts.mentions off, a drafted mention reply says nothing', () => {
    const r = rig(undefined, false);
    r.bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c1', trigger: 'mention', ts: 1 });
    r.bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c1', text: 'hello there', ts: 2, replyId: 'r-9' });
    expect(r.says()).toEqual([]);
  });

  it('a command reply is still spoken with the commands switch on', () => {
    const r = rig();
    r.bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c2', trigger: 'command', ts: 1 });
    r.bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c2', text: 'the discord is open', ts: 2, replyId: 'r-10' });
    expect(r.says()).toEqual([{ text: 'the discord is open', source: 'chat', sayId: 'r-10' }]);
  });
});
