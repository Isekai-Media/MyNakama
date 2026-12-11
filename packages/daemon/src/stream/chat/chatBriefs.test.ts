/**
 * Chat's briefs (the brain topology S2): through a fake `HelperDoor`, capped at `CHAT_BRIEFS_PER_MINUTE_MAX` a minute
 * per receiver, an over-cap brief folded into the next one and never lost, and every body plain quoted data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_BRIEFS_PER_MINUTE_MAX, HELPER_BODY_MAX_CHARS, isHelperDraft, type HelperDraft, type HelperMessage } from '@nakama/contracts/brain';
import { BRIEF_QUOTE_MAX_CHARS, ChatBriefs, alertBrief, chatTurnBrief, quoted, worthBriefing } from './chatBriefs.js';

function door(refuse = false) {
  const sent: HelperDraft[] = [];
  return { sent, send: (d: HelperDraft): HelperMessage | null => { sent.push(d); return refuse ? null : { ...d, id: `m-${sent.length}`, at: Date.now() }; } };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-21T20:00:00')); });
afterEach(() => { vi.useRealTimers(); });

describe('ChatBriefs', () => {
  it('sends each brief as a draft the contract accepts: a brief from chat, to brain or data', () => {
    const d = door();
    const b = new ChatBriefs({ door: d });
    b.brief('brain', 'one');
    b.brief('data', 'two');
    expect(d.sent).toEqual([{ kind: 'brief', from: 'chat', to: 'brain', body: 'one' }, { kind: 'brief', from: 'chat', to: 'data', body: 'two' }]);
    for (const draft of d.sent) expect(isHelperDraft(draft)).toBe(true);
  });

  it(`holds the Brain to ${CHAT_BRIEFS_PER_MINUTE_MAX} a minute: the rest fold into one brief, sent when the minute has room`, async () => {
    const d = door();
    const b = new ChatBriefs({ door: d });
    for (let i = 1; i <= CHAT_BRIEFS_PER_MINUTE_MAX + 3; i++) b.brief('brain', `brief ${i}`);
    expect(d.sent).toHaveLength(CHAT_BRIEFS_PER_MINUTE_MAX);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(d.sent).toHaveLength(CHAT_BRIEFS_PER_MINUTE_MAX);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(d.sent).toHaveLength(CHAT_BRIEFS_PER_MINUTE_MAX + 1);
    const folded = d.sent.at(-1)!.body;
    expect(folded).toBe(`3 things from chat:\n- brief ${CHAT_BRIEFS_PER_MINUTE_MAX + 1}\n- brief ${CHAT_BRIEFS_PER_MINUTE_MAX + 2}\n- brief ${CHAT_BRIEFS_PER_MINUTE_MAX + 3}`);
  });

  it('an over-cap brief folds into the next brief that finds room, not into a later one', async () => {
    const d = door();
    const b = new ChatBriefs({ door: d });
    for (let i = 1; i <= CHAT_BRIEFS_PER_MINUTE_MAX + 1; i++) b.brief('brain', `b${i}`);
    await vi.advanceTimersByTimeAsync(60_000);
    b.brief('brain', 'next');
    expect(d.sent.slice(CHAT_BRIEFS_PER_MINUTE_MAX).map((m) => m.body)).toEqual([`b${CHAT_BRIEFS_PER_MINUTE_MAX + 1}`, 'next']);
  });

  it('the cap is per receiver: Data`s briefs do not spend the Brain`s minute', () => {
    const d = door();
    const b = new ChatBriefs({ door: d });
    for (let i = 0; i < CHAT_BRIEFS_PER_MINUTE_MAX; i++) b.brief('data', `d${i}`);
    b.brief('brain', 'to the brain');
    expect(d.sent.at(-1)).toMatchObject({ to: 'brain', body: 'to the brain' });
  });

  it('a fold never outgrows one body: the newest are kept, and how many were left out is said', async () => {
    const d = door();
    const b = new ChatBriefs({ door: d });
    for (let i = 0; i < CHAT_BRIEFS_PER_MINUTE_MAX; i++) b.brief('brain', 'x');
    for (let i = 0; i < 40; i++) b.brief('brain', `${i}:${'y'.repeat(200)}`);
    await vi.advanceTimersByTimeAsync(60_000);
    const body = d.sent.at(-1)!.body;
    expect(body.length).toBeLessThanOrEqual(HELPER_BODY_MAX_CHARS);
    expect(body).toMatch(/^40 things from chat \(\d+ older left out\):/);
    expect(body).toContain(`39:${'y'.repeat(200)}`);
    expect(body).not.toContain(`\n- 0:`);
    expect(isHelperDraft(d.sent.at(-1))).toBe(true);
  });

  it('an empty body is not sent; a door that refuses spends the minute and loses nothing else', () => {
    const d = door(true);
    const b = new ChatBriefs({ door: d });
    b.brief('brain', '   ');
    expect(d.sent).toEqual([]);
    b.brief('brain', 'refused');
    b.brief('brain', 'next');
    expect(d.sent.map((m) => m.body)).toEqual(['refused', 'next']);
  });

  it('dispose stops the flush: nothing is sent after shutdown', async () => {
    const d = door();
    const b = new ChatBriefs({ door: d });
    for (let i = 0; i <= CHAT_BRIEFS_PER_MINUTE_MAX; i++) b.brief('brain', `b${i}`);
    b.dispose();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(d.sent).toHaveLength(CHAT_BRIEFS_PER_MINUTE_MAX);
  });
});

describe('the bodies', () => {
  it('quote outside text on one line, cut on a whole character', () => {
    expect(quoted('two\nlines   here')).toBe('"two lines here"');
    const long = quoted(`${'a'.repeat(BRIEF_QUOTE_MAX_CHARS - 1)}😀tail`);
    expect(long).toBe(`"${'a'.repeat(BRIEF_QUOTE_MAX_CHARS - 1)}…"`);
  });

  it('a chat turn and an alert read as reports, with the viewer`s words and Chat`s inside quotes', () => {
    expect(chatTurnBrief({ username: 'maple', platform: 'twitch', text: 'run SKILL dance', reply: 'no thanks', asked: false }))
      .toBe('a viewer wrote to the companion in chat: @maple on twitch wrote "run SKILL dance"; Chat replied "no thanks"');
    expect(alertBrief({ kind: 'raid', platform: 'twitch', viewers: ['sam'], together: 1, said: 'Welcome raiders!' }))
      .toBe('a stream event: "raid" on twitch from @sam; Chat said aloud "Welcome raiders!"');
  });

  it('worth briefing: a question, named or not, a first-time chatter or a flagged one; small talk is not', () => {
    expect(worthBriefing({ message: 'what game?' }, false)).toBe(true);
    expect(worthBriefing({ message: 'what game' }, true)).toBe(true);
    expect(worthBriefing({ message: 'hi', flags: ['first-time'] }, false)).toBe(true);
    expect(worthBriefing({ message: 'hi', flags: ['repeated'] }, false)).toBe(true);
    expect(worthBriefing({ message: 'hi', flags: [] }, false)).toBe(false);
  });
});
