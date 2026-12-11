/** Slice D: each chat line's route, from the `reply.*` views of its chatId and the hidden marks. */
import { describe, expect, it } from 'vitest';
import type { ChatEvent } from '../api/events.ts';
import type { ReplyView } from '../store/replies.ts';
import { SKIP_REASON_LABEL, chatLineProps, chatRoute } from './chatRoute.ts';

const view = (over: Partial<ReplyView>): ReplyView => ({ key: 'c:p', chatId: 'c', personaId: 'p', status: 'working', ts: 1, ...over });
const names = new Map([['p', 'Tovar'], ['q', 'Ember']]);

describe('the route of one chat line', () => {
  it('a line no persona took up is seen', () => {
    expect(chatRoute(undefined).route).toBe('seen');
    expect(chatRoute([]).route).toBe('seen');
  });
  it('working and a draft not yet sent are working, and say which', () => {
    expect(chatRoute([view({ status: 'working', trigger: 'mention' })])).toMatchObject({ route: 'working', reason: 'Thinking of a reply' });
    expect(chatRoute([view({ status: 'working', trigger: 'command' })]).reason).toBe('Running the command');
    expect(chatRoute([view({ status: 'draft', text: 'hi' })]).route).toBe('working');
  });
  it('a sent reply is posted, with its words and who answered', () => {
    expect(chatRoute([view({ status: 'sent', text: 'hello', action: 'Reply' })], { names }))
      .toEqual({ route: 'posted', reason: 'Posted to chat by Streamer.bot', reply: { by: 'Tovar', text: 'hello' } });
  });
  it('a voice-only skip is spoken, not posted', () => {
    const r = chatRoute([view({ status: 'skipped', reason: 'voice_only', text: 'said aloud' })], { names });
    expect(r).toMatchObject({ route: 'spoken', reply: { by: 'Tovar', text: 'said aloud' } });
    expect(r.reason).toContain('Send as bot');
  });
  it('held_for_review is held', () => {
    expect(chatRoute([view({ status: 'skipped', reason: 'held_for_review' })])).toMatchObject({ route: 'held', reason: 'Held for your review' });
  });
  it('any other skip and a failure are dropped, with the reason in words', () => {
    expect(chatRoute([view({ status: 'skipped', reason: 'cooldown_chatter' })])).toMatchObject({ route: 'dropped', reason: 'Skipped: on cooldown (per-chatter)' });
    expect(chatRoute([view({ status: 'skipped', reason: 'decoder_skip', detail: 'off topic' })]).reason).toBe('Skipped: persona chose to skip: off topic');
    expect(chatRoute([view({ status: 'skipped', reason: 'cooldown_persona', detail: 'internal' })]).reason).toBe('Skipped: on cooldown (per-persona)');
    expect(chatRoute([view({ status: 'failed', reason: 'sb_not_connected', detail: 'socket closed' })]))
      .toMatchObject({ route: 'dropped', reason: 'Send failed: Streamer.bot not connected (socket closed)' });
    expect(chatRoute([view({ status: 'skipped', reason: 'some_new_reason' })]).reason).toBe('Skipped: some_new_reason');
  });
  it('a hidden line is hidden, whatever its replies say', () => {
    expect(chatRoute([view({ status: 'sent', text: 'x' })], { hidden: true })).toMatchObject({ route: 'hidden', reason: 'Hidden from the desk and the stream picture' });
  });
  it('with several personas, the most final reply wins, then the latest', () => {
    const two = [view({ personaId: 'p', status: 'working', ts: 5 }), view({ key: 'c:q', personaId: 'q', status: 'sent', text: 'yo', ts: 2 })];
    expect(chatRoute(two, { names })).toMatchObject({ route: 'posted', reply: { by: 'Ember', text: 'yo' } });
    const skips = [view({ status: 'skipped', reason: 'held_for_review', ts: 1 }), view({ key: 'c:q', personaId: 'q', status: 'skipped', reason: 'persona_busy', ts: 3 })];
    expect(chatRoute(skips).route).toBe('dropped');
  });
  it('an unknown persona answers under its id', () => {
    expect(chatRoute([view({ personaId: 'ghost', status: 'sent', text: 'boo' })], { names }).reply?.by).toBe('ghost');
  });
});

describe('a chat event as the kit chat line', () => {
  const event: ChatEvent = { id: 'c', ts: 9, platform: 'kick', username: 'v', displayName: 'Viewer', message: 'hi', flags: ['bare-link', 'first-time'], isBot: true };
  it('keeps the event\'s words and adds its route, its flags and Bot', () => {
    expect(chatLineProps(event, [view({ status: 'skipped', reason: 'held_for_review' })])).toMatchObject({
      displayName: 'Viewer', platform: 'kick', message: 'hi', ts: 9, route: 'held', flags: ['Bare link', 'First time', 'Bot'],
    });
  });
  it('a line with no flags has none', () => {
    expect(chatLineProps({ ...event, flags: undefined, isBot: false }, undefined).flags).toEqual([]);
  });
});

// Fix round (review finding 4): the bot send's refusals and the persona's stop or block before a send, in words.
describe('the skip reasons a withheld draft carries', () => {
  const view = (reason: string): ReplyView => ({ personaId: 'p', chatId: 'c1', status: 'skipped', reason, ts: 1 } as ReplyView);
  it.each([
    ['bot_not_connected', 'the bot account is not connected'],
    ['bot_sender_unavailable', 'the bot account cannot post right now'],
    ['bot_platform_unavailable', 'the bot cannot post on this platform'],
    ['bot_command_refused', 'the platform refused the bot command'],
    ['persona_stopped_before_send', 'persona stopped before sending'],
    ['persona_blocked_before_send', 'persona was blocked before sending'],
  ])('%s reads as words', (code, words) => {
    expect(SKIP_REASON_LABEL[code]).toBe(words);
    expect(chatRoute([view(code)], { hidden: false, names: new Map() }).reason).toContain(words);
  });
  it('an unknown code still shows as itself', () => {
    expect(chatRoute([view('brand_new_code')], { hidden: false, names: new Map() }).reason).toContain('brand_new_code');
  });
});

describe('a Brain chat turn that said nothing (the tool-list wall, Phase 2)', () => {
  const silent = (detail?: string) => chatRoute([view({ status: 'skipped', reason: 'brain_chat_silent', ...(detail ? { detail } : {}) })]).reason;
  it('has a label of its own, never the raw code', () => {
    expect(SKIP_REASON_LABEL.brain_chat_silent).toBe('the Brain gave no reply');
    expect(silent()).toBe('Skipped: the Brain gave no reply');
  });
  it('shows a safety stop\'s own words, which name the tool and say Nakama needs an update; any other detail stays internal', () => {
    const stop = 'Safety stop: its tool list holds a tool Nakama does not know (advisor). Nakama needs an update for this version of Claude. The conversation was ended; the next thing you say starts a new one.';
    expect(silent(stop)).toBe(`Skipped: the Brain gave no reply: ${stop}`);
    expect(silent('withdrawn')).toBe('Skipped: the Brain gave no reply');
  });
});
