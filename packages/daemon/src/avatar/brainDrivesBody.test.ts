/**
 * Brain drives the body: the late body and the rules it reads.
 *
 * - The late body (the 12-01 test, 22:47 and 22:48): the warm-up brief went up before the body joined, and it said
 *   "never write a movement or actions row until Nakama sends this brief again". The Brain kept that "never" for the
 *   whole session. The brief now says the list comes when the body connects, and forbids no row.
 * - 22:49 ("what was the last response you just said"): the chat helper had spoken a line in the companion's name,
 *   and the Brain never heard of it. Every line the chat helper says aloud is now kept, as data, for the Brain's next
 *   streamer turn: one short `You said this aloud to chat: "…"` line (its own words; ruling 2), never parsed, never an act.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompanionBody } from './body.js';
import { REPORTS_RULE } from './conversation.js';
import { AvatarBrain, EVENT_BURST_WINDOW_MS } from './brain.js';
import { CHAT_SAID_MAX_CHARS, CHAT_SAID_MAX_LINES, CHAT_SAID_PREFIX, ChatSaid } from './chatSaid.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand } from './types.js';
import type { PersonaConfig } from '../personas/types.js';

describe('the brief before the body connects forbids no row', () => {
  const page = () => new CompanionBody({ send: () => undefined }).pageParts().body;

  it('says the list comes when the body connects, and never says "never write a movement or actions row"', () => {
    const text = page();
    expect(text).toContain('Your body is not connected right now');
    expect(text).not.toMatch(/never write a movement/i);
    expect(text).not.toMatch(/never write .*actions row/i);
    expect(text).toContain('Nakama sends this brief again with the list the moment your body connects');
    expect(text).toContain("the movement and actions rows are yours on the streamer's voice turns");
  });

  it('once the body joins, the brief is the list, and the not-connected sentence is gone', () => {
    const body = new CompanionBody({ send: () => undefined });
    body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sleep', does: 'curls up and sleeps' }], places: [], energies: [{ name: 'idle', is: 'idle' }] } });
    const text = body.pageParts().body;
    expect(text).not.toContain('Your body is not connected right now');
    expect(text).toContain('action sleep: curls up and sleeps');
  });
});

describe('ChatSaid: what the chat helper said aloud, kept for the Brain', () => {
  it('a said line is picked as one "you said (chat)" line, and committed lines are gone', () => {
    const said = new ChatSaid();
    said.add("  I'm Tovar Quillon,\n nice to meet you!  ");
    const pick = said.pick();
    expect(pick.lines).toEqual([`${CHAT_SAID_PREFIX} "I'm Tovar Quillon, nice to meet you!"`]);
    pick.commit();
    expect(said.pick().lines).toEqual([]);
  });

  it('a line said after the pick waits for the next turn: commit takes only what it picked', () => {
    const said = new ChatSaid();
    said.add('one');
    const pick = said.pick();
    said.add('two');
    pick.commit();
    expect(said.pick().lines).toEqual([`${CHAT_SAID_PREFIX} "two"`]);
  });

  it('an unanswered turn keeps them: no commit, the next pick has them again', () => {
    const said = new ChatSaid();
    said.add('one');
    said.pick();
    expect(said.pick().lines).toEqual([`${CHAT_SAID_PREFIX} "one"`]);
  });

  it('is bounded: the newest lines, each cut whole', () => {
    const said = new ChatSaid();
    for (let i = 0; i < CHAT_SAID_MAX_LINES + 3; i++) said.add(`line ${i}`);
    said.add('x'.repeat(CHAT_SAID_MAX_CHARS + 50));
    const { lines } = said.pick();
    expect(lines).toHaveLength(CHAT_SAID_MAX_LINES);
    expect(lines.at(-1)!.length).toBeLessThanOrEqual(CHAT_SAID_PREFIX.length + CHAT_SAID_MAX_CHARS + 4);
    expect(lines[0]).toContain(`line ${CHAT_SAID_MAX_LINES + 3 - (CHAT_SAID_MAX_LINES - 1)}`);
  });

  it('keeps nothing for an empty line', () => {
    const said = new ChatSaid();
    said.add('   \n ');
    expect(said.pick().lines).toEqual([]);
  });
});

describe('the chat helper\'s mouth tells what it said, and only what it said', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function rig(reply: string | undefined, onChatSaid = vi.fn()) {
    const bus = new EventBus();
    const sent: AvatarCommand[] = [];
    const hub = { sent, connected: true, send: (c: AvatarCommand) => sent.push(c) };
    const persona = { id: 'tovar', avatar: { ...defaultAvatarConfig(), enabled: true, tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: false } } } as unknown as PersonaConfig;
    new AvatarBrain({
      bus, hub: hub as never, manager: { list: () => [{ persona, state: 'running' }] } as never, onChatSaid,
      events: { on: () => true, answer: async (_e, turn) => { turn.begin(); return { ok: true, reply }; } },
    });
    return { bus, sent, onChatSaid };
  }
  const follow = { type: 'alert' as const, kind: 'follow', platform: 'twitch' as const, user: 'Alice', ts: Date.now() };

  it('an alert line the chat helper drafted is said, and handed on as the words that were said', async () => {
    const w = rig('Welcome in, **Alice**!');
    w.bus.publish(follow as never);
    await vi.advanceTimersByTimeAsync(EVENT_BURST_WINDOW_MS);
    const says = w.sent.filter((c) => c.cmd === 'say').map((c) => (c as { text: string }).text);
    expect(says).toHaveLength(1);
    expect(w.onChatSaid).toHaveBeenCalledTimes(1);
    expect(w.onChatSaid).toHaveBeenCalledWith(says[0]);
  });

  it('a template line (no draft) is not the chat helper\'s: nothing is handed on', async () => {
    const w = rig(undefined);
    w.bus.publish(follow as never);
    await vi.advanceTimersByTimeAsync(EVENT_BURST_WINDOW_MS);
    expect(w.sent.some((c) => c.cmd === 'say')).toBe(true);
    expect(w.onChatSaid).not.toHaveBeenCalled();
  });
});

/** Ruling 2: one character speaks, whichever seat wrote the line. The said line reaches the Brain
 *  as its own words, so asked what it just said it answers "I said …", and it never names a helper on stream. */
describe('the said line is the persona\'s own voice', () => {
  it('reads "You said this aloud to chat:", with no "(chat)" tag and no helper named', () => {
    const said = new ChatSaid();
    said.add('Welcome in, Alice!');
    const [line] = said.pick().lines;
    expect(CHAT_SAID_PREFIX).toBe('You said this aloud to chat:');
    expect(line).toBe('You said this aloud to chat: "Welcome in, Alice!"');
    expect(line).not.toMatch(/helper|\(chat\)/i);
  });

  it('the inbox rule tells the Brain such a line is its own words, said in its own voice, and names no helper', () => {
    expect(REPORTS_RULE).toContain(`"${CHAT_SAID_PREFIX}"`);
    expect(REPORTS_RULE).toMatch(/your own words/i);
    expect(REPORTS_RULE).toContain('"I said');
    expect(REPORTS_RULE).not.toMatch(/helper/i);
  });
});
