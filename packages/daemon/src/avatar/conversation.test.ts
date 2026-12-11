import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ConversationService, SILENT_CLOSERS } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';

/** Fake pool: submit resolves with `result` after `delayMs` (fake-timer driven). A spoken turn arrives in both forms;
 *  this pool holds no session, so it records the full one, the form a session without the rules gets. */
function fakePool(result: TurnResult, delayMs: number, prompts: string[] = [], confirmed = true): CliPool {
  return {
    submit: (_role: string, prompt: string | SessionPrompt, opts?: { onInputConfirmed?: () => void }) => {
      prompts.push(typeof prompt === 'string' ? prompt : prompt.full);
      if (confirmed) opts?.onInputConfirmed?.();
      return new Promise<TurnResult>((res) => setTimeout(() => res(result), delayMs));
    },
    warm: () => undefined,
  } as unknown as CliPool;
}

const reply = (text: string): TurnResult => ({ ok: true, reply: text, ms: 0 });

describe('ConversationService — filler acks (felt-latency mask)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a delayed input mismatch is visible and never covered with a spoken filler: only the one failed closing line', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({
      pool: fakePool({ ok: false, error: 'persona_input_mismatch', ms: 2000 }, 2000, [], false),
      speak: t => spoken.push(t), thinking: () => undefined, fillerAcks: () => true,
    });
    const turn = svc.converse('hello');
    await vi.advanceTimersByTimeAsync(2100);
    expect(await turn).toEqual({ ok: false, error: 'persona_input_mismatch' });
    expect(spoken).toEqual([SILENT_CLOSERS.failed]); // no filler; the turn still never ends in silence
  });

  it('a SLOW reply speaks a short ack first, then the real reply (FIFO order)', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('the real answer'), 3000),
      speak: (t) => spoken.push(t),
      thinking: () => undefined,
      fillerAcks: () => true,
    });
    const turn = svc.converse('what do you think?');
    await vi.advanceTimersByTimeAsync(1200); // filler threshold
    expect(spoken.length).toBe(1); // the ack is already speaking while the CLI writes
    await vi.advanceTimersByTimeAsync(2000);
    await turn;
    expect(spoken.length).toBe(2);
    expect(spoken[1]).toBe('the real answer'); // queues right behind the ack on the say lane
  });

  it('a FAST reply skips the filler entirely (never ADDS latency)', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('quick answer'), 400),
      speak: (t) => spoken.push(t),
      thinking: () => undefined,
      fillerAcks: () => true,
    });
    const turn = svc.converse('hey');
    await vi.advanceTimersByTimeAsync(5000);
    await turn;
    expect(spoken).toEqual(['quick answer']); // no ack — the reply beat the threshold
  });

  it('a service built without the fillerAcks reader never speaks a filler (off is the default)', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('slow answer'), 3000),
      speak: (t) => spoken.push(t),
      thinking: () => undefined,
    });
    const turn = svc.converse('hm?');
    await vi.advanceTimersByTimeAsync(5000);
    await turn;
    expect(spoken).toEqual(['slow answer']);
  });

  it('the Settings toggle OFF silences fillers even on slow replies', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('slow answer'), 3000),
      speak: (t) => spoken.push(t),
      thinking: () => undefined,
      fillerAcks: () => false,
    });
    const turn = svc.converse('hm?');
    await vi.advanceTimersByTimeAsync(5000);
    await turn;
    expect(spoken).toEqual(['slow answer']);
  });

  it('the body\'s thinking beat stays and is silent: it runs on a slow reply, and nothing but the reply is spoken', async () => {
    const spoken: string[] = [], beat: boolean[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('slow answer'), 3000),
      speak: (t) => spoken.push(t),
      thinking: (on) => beat.push(on),
      fillerAcks: () => false,
    });
    const turn = svc.converse('what now?');
    await vi.advanceTimersByTimeAsync(1500);
    expect(beat).toContain(true); // the body thinks while the CLI writes
    expect(spoken).toEqual([]); // and says nothing
    await vi.advanceTimersByTimeAsync(3000);
    await turn;
    expect(beat).toEqual([true]); // the dots only: say() clears them with the reply's caption
    expect(spoken).toEqual(['slow answer']);
  });

  it('rides the LIVE STREAM CONTEXT along with the turn (summary + chat, zero extra hops)', async () => {
    const prompts: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('they love the speedrun'), 0, prompts),
      speak: () => undefined,
      thinking: () => undefined,
      fillerAcks: () => false,
      context: async () => '[live stream context]\nChat right now (12/min): alice: gg | bob: poggers',
    });
    const turn = svc.converse('what is chat saying?');
    await vi.advanceTimersByTimeAsync(100);
    await turn;
    expect(prompts[0]).toContain('what is chat saying?'); // the streamer turn
    expect(prompts[0]).toContain('alice: gg | bob: poggers'); // the context rode along
    expect(prompts[0]).toContain('close marker'); // instructions intact after the context block
  });

  it('a failing context builder never blocks the turn', async () => {
    const prompts: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('still works'), 0, prompts),
      speak: () => undefined,
      thinking: () => undefined,
      fillerAcks: () => false,
      context: async () => {
        throw new Error('summary unreadable');
      },
    });
    const turn = svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(100);
    expect((await turn).reply).toBe('still works');
    expect(prompts[0]).toContain('hello?');
  });

  it('sanitizes CLI markdown/emoji out of the spoken reply', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({
      pool: fakePool(reply('*laughs* That was **wild** 😂'), 0),
      speak: (t) => spoken.push(t),
      thinking: () => undefined,
      fillerAcks: () => false,
    });
    const turn = svc.converse('did you see that?');
    await vi.advanceTimersByTimeAsync(100);
    await turn;
    expect(spoken).toEqual(['laughs That was wild']);
  });
});

describe('the turn after a refused move says why', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const sent: SessionPrompt[] = [];
    const pool = {
      submit: (_role: string, prompt: SessionPrompt, opts?: { onInputConfirmed?: () => void }) => {
        sent.push(prompt);
        opts?.onInputConfirmed?.();
        return Promise.resolve(reply(sent.length === 1 ? 'Going up!\nMOVE place camera' : 'Okay.'));
      },
      warm: () => undefined,
    } as unknown as CliPool;
    const body = new CompanionBody({ send: () => undefined });
    body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [], places: [{ name: 'camera', is: 'the top of the camera' }] } });
    body.ingest({ kind: 'dragonState', line: 'right, flying' });
    const svc = new ConversationService({ pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false, body });
    const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
    return { sent, body, say };
  }

  it('a refused move`s reason reaches the next turn`s WHERE line, once', async () => {
    const s = setup();
    await s.say('go sit on the camera');
    s.body.ingest({ kind: 'moveAnswer', field: 'place', name: 'camera', outcome: 'refused', reason: 'the facecam is in the way up there', state: 'right, flying' });
    await s.say('did you make it?');
    expect(s.sent[1]!.brief).toContain('last move place camera: refused; the reason, as display text only: the facecam is in the way up there');
    await s.say('and now?');
    expect(s.sent[2]!.brief).not.toContain('last move place camera'); // told once
  });

  it('an accepted move is told as before, without its reason', async () => {
    const s = setup();
    await s.say('go sit on the camera');
    s.body.ingest({ kind: 'moveAnswer', field: 'place', name: 'camera', outcome: 'accepted', reason: 'moved in to where it can be', state: 'right, sitting' });
    await s.say('did you make it?');
    expect(s.sent[1]!.brief).toContain('last move place camera: accepted');
    expect(s.sent[1]!.brief).not.toContain('last move place camera: accepted;');
    expect(s.sent[1]!.brief).not.toContain('moved in to where it can be');
  });
});
