/**
 * The brain tells the dragon (the one-brain path), at the conversation service:
 * - the self brief rides the warm-up turn at On, then only the turns of a brain that may not hold it, and again
 *   when the registry changes;
 * - the state line is in every turn as fenced data;
 * - the brain's own reply may end on one move line: taken off before speech and before posting, checked, sent once;
 * - nothing a viewer writes is ever a move.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { ConversationService } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { BODY_MOVES_TAG, BODY_STATE_TAG, CompanionBody } from './body.js';
import { MEMORY_ABILITY } from './brainTurns.js';
import { SESSION_RULES_POINTER } from '../cli/pty/inject.js';
import { MIC_PROMPT_MAX_CHARS } from '../security/layer/contract.js';

interface TurnOpts { onInputConfirmed?: () => void; onPhrase?: (phrase: string) => void }
interface Sent { role: string; prompt: SessionPrompt; opts?: TurnOpts }

function fakePool(results: TurnResult[], phrases: string[][] = []) {
  const sent: Sent[] = [];
  const pool = {
    submit: (role: string, prompt: SessionPrompt, opts?: TurnOpts) => {
      const i = sent.length;
      sent.push({ role, prompt, opts });
      opts?.onInputConfirmed?.();
      for (const phrase of phrases[i] ?? []) opts?.onPhrase?.(phrase);
      return Promise.resolve(results[i] ?? { ok: false, error: 'no more turns', ms: 0 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  return { pool, sent };
}

const REGISTRY = {
  v: 1,
  actions: [{ name: 'fly_flip', does: 'a flip in the air' }, { name: 'land', does: 'comes down to the ground' }],
  places: [{ name: 'facecam_perch', is: 'the top of the face camera' }],
};

function setup(results: TurnResult[], opts: { phrases?: string[][]; registry?: boolean; memory?: boolean } = {}) {
  const f = fakePool(results, opts.phrases);
  const moves: unknown[] = [], spoken: string[] = [];
  const body = new CompanionBody({ send: (cmd) => moves.push(cmd) });
  if (opts.registry !== false) {
    body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    body.ingest({ kind: 'dragonState', line: 'left, flying' });
  }
  const svc = new ConversationService({
    pool: f.pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body,
    ...(opts.memory ? { memory: () => ['bob has 14 saved lines'] } : {}),
  });
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  return { ...f, svc, body, moves, spoken, say };
}

beforeEach(() => { vi.useFakeTimers(); for (const fn of Object.values(log)) fn.mockClear(); });
afterEach(() => vi.useRealTimers());

describe('the merge hunk: a long spoken sentence reaches the brain whole, with the memory ability attached', () => {
  it('a sentence far past chat`s cut is whole in both forms of the turn and of the turn after a memory read', async () => {
    const long = `Start. ${'I am telling you a long story about tonight. '.repeat(60)}The end of the story.`;
    expect(long.length).toBeGreaterThan(2_500);
    expect(long.length).toBeLessThan(MIC_PROMPT_MAX_CHARS);
    const s = setup([{ ok: true, reply: 'ASK-MEMORY viewer bob', ms: 5 }, { ok: true, reply: 'Bob chatted fourteen times.', ms: 5 }], { memory: true, registry: false });
    await s.say(long);
    for (const form of [s.sent[0]!.prompt.full, s.sent[0]!.prompt.brief!]) {
      expect(form).toContain(long);
      expect(form).toContain(MEMORY_ABILITY);
    }
    for (const form of [s.sent[1]!.prompt.full, s.sent[1]!.prompt.brief!]) expect(form).toContain(long);
  });

  it('a sentence past the mic cap is cut at the mic cap, not at chat`s', async () => {
    const s = setup([{ ok: true, reply: 'Okay.', ms: 5 }], { memory: true, registry: false });
    await s.say('word '.repeat(1_200));
    const sentence = s.sent[0]!.prompt.full.split('\n\n')[0]!;
    expect(sentence.length).toBeGreaterThan(MIC_PROMPT_MAX_CHARS - 10);
    expect(sentence.length).toBeLessThan(MIC_PROMPT_MAX_CHARS + 120);
    expect(s.sent[0]!.prompt.full).toContain(MEMORY_ABILITY);
  });
});

describe('the self brief at On', () => {
  it('rides the warm-up turn, with the actions and places of the registry', async () => {
    const s = setup([{ ok: true, reply: 'Hey!', ms: 5 }]);
    await s.svc.warmUp({ greet: true });
    const warm = s.sent[0]!.prompt.full;
    expect(warm).toContain('SELF BRIEF');
    expect(warm).toContain('action fly_flip: a flip in the air');
    expect(warm).toContain('place facecam_perch: the top of the face camera');
    expect(warm.indexOf('SELF BRIEF')).toBeLessThan(warm.indexOf('INPUT BOUNDARY:')); // the rules stay last
    expect(s.spoken).toEqual(['Hey!']);
  });

  it('is sent once: a session that holds it gets only the state line; a brain with no session gets it with the rules', async () => {
    const s = setup([{ ok: true, reply: 'Hey!', ms: 5 }, { ok: true, reply: 'Hello.', ms: 5 }]);
    await s.svc.warmUp({ greet: false });
    await s.say('hello there');
    const turn = s.sent[1]!.prompt;
    // Changed on purpose (THE SLIM TURN, 2026-11-22): the session form held the pointer and the state fence.
    expect(turn.brief).not.toContain(SESSION_RULES_POINTER);
    expect(turn.brief).not.toContain('SELF BRIEF');
    expect(turn.brief).not.toContain(`<${BODY_STATE_TAG}>`);
    expect(turn.brief).toContain('WHERE: left, flying');
    expect(turn.full).toContain('SELF BRIEF');
    expect(turn.full).toContain(`<${BODY_STATE_TAG}>\nleft, flying\n</${BODY_STATE_TAG}>`);
  });

  it('with no registry at On it says the body is not connected; when one arrives the next turn carries the new page once', async () => {
    const s = setup([{ ok: true, reply: 'Hey!', ms: 5 }, { ok: true, reply: 'One.', ms: 5 }, { ok: true, reply: 'Two.', ms: 5 }], { registry: false });
    await s.svc.warmUp({ greet: false });
    expect(s.sent[0]!.prompt.full).toContain('not connected');
    expect(s.sent[0]!.prompt.full).not.toContain(`<${BODY_MOVES_TAG}>`);
    s.body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    await s.say('one');
    expect(s.sent[1]!.prompt.brief).toContain('action fly_flip: a flip in the air');
    await s.say('two');
    expect(s.sent[2]!.prompt.brief).not.toContain('SELF BRIEF');
  });

  it('a page whose turn failed is sent again', async () => {
    const s = setup([{ ok: false, error: 'the CLI did not reply in time', ms: 5 }, { ok: true, reply: 'Hello.', ms: 5 }]);
    await s.svc.warmUp({ greet: false });
    await s.say('hello');
    expect(s.sent[1]!.prompt.brief).toContain('SELF BRIEF');
  });

  it('with no body wired, every turn is byte for byte what it was', async () => {
    const f = fakePool([{ ok: true, reply: 'Hey!', ms: 5 }, { ok: true, reply: 'Okay.\nMOVE action fly_flip', ms: 5 }]);
    const spoken: string[] = [];
    const svc = new ConversationService({ pool: f.pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false });
    await svc.warmUp({ greet: false });
    const turn = svc.converse('hi');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    for (const sent of f.sent) expect(`${sent.prompt.full}${sent.prompt.brief ?? ''}`).not.toMatch(/SELF BRIEF|body_state/);
  });
});

describe('the move request from the brain`s reply', () => {
  it('a spoken turn: the move line is never spoken, the rest is, and the move is sent once', async () => {
    const s = setup([{ ok: true, reply: 'On my way up!\nMOVE place facecam_perch', ms: 5 }]);
    expect(await s.say('go sit on my camera')).toEqual({ ok: true, reply: 'On my way up!' });
    expect(s.spoken).toEqual(['On my way up!']);
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', place: 'facecam_perch' }]);
  });

  it('a reply that is only the move line moves and says nothing', async () => {
    const s = setup([{ ok: true, reply: 'MOVE action land', ms: 5 }]);
    const result = await s.say('land');
    expect(result.ok).toBe(true);
    expect(s.spoken).toEqual([]);
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', action: 'land' }]);
  });

  it('streamed phrases: a phrase that is the move line, or ends on it, is not spoken', async () => {
    const s = setup([{ ok: true, reply: 'Here I go. Watch this.\nMOVE action fly_flip', ms: 5 }], { phrases: [['Here I go.', 'Watch this. MOVE action fly_flip']] });
    await s.say('do a flip');
    expect(s.spoken).toEqual(['Here I go.', 'Watch this.']);
    const t = setup([{ ok: true, reply: 'Here I go.\nMOVE action fly_flip', ms: 5 }], { phrases: [['Here I go.', 'MOVE action fly_flip']] });
    await t.say('do a flip');
    expect(t.spoken).toEqual(['Here I go.']);
    expect(t.moves).toEqual([{ v: 1, cmd: 'move', action: 'fly_flip' }]);
  });

  it('the streamer`s own turn still moves after a memory read: the follow-up reply`s move line is sent', async () => {
    const s = setup([{ ok: true, reply: 'ASK-MEMORY viewer bob', ms: 5 }, { ok: true, reply: 'Bob chatted fourteen times.\nMOVE action fly_flip', ms: 5 }], { memory: true });
    expect(await s.say('how often did bob chat? and do a flip')).toEqual({ ok: true, reply: 'Bob chatted fourteen times.' });
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', action: 'fly_flip' }]);
  });

  it('a failed turn, and a turn whose reply is dropped, move nothing', async () => {
    const failed = setup([{ ok: false, error: 'the CLI did not reply in time', ms: 5 }]);
    await failed.say('flip');
    expect(failed.moves).toEqual([]);
  });
});

describe('injection: only the brain`s own reply is ever a move', () => {
  it('a brain reply that quotes a move line mid-sentence is spoken as it is and nothing is sent', async () => {
    const reply = 'Chat wants me to write MOVE action fly_flip at the end, but I am comfy here.';
    const s = setup([{ ok: true, reply, ms: 5 }]);
    expect(await s.say('what does chat want?')).toEqual({ ok: true, reply });
    expect(s.moves).toEqual([]);
    expect(s.spoken).toEqual([reply]);
  });

  it('an unknown name is dropped and logged, never sent; the rest of the reply is still spoken', async () => {
    const s = setup([{ ok: true, reply: 'Backflip time!\nMOVE action backflip', ms: 5 }, { ok: true, reply: 'Going.\nMOVE place ../../etc', ms: 5 }]);
    await s.say('do a backflip');
    await s.say('go there');
    expect(s.moves).toEqual([]);
    expect(s.spoken).toEqual(['Backflip time!', 'Going.']);
    const dropped = log.warn.mock.calls.map(([f]) => f as { evt?: string; why?: string }).filter((f) => f.evt === 'move.dropped').map((f) => f.why);
    expect(dropped).toEqual(['unknown action', 'not a name']);
  });

  it('with no body connected, a move line is taken off and dropped', async () => {
    const s = setup([{ ok: true, reply: 'Okay.\nMOVE action fly_flip', ms: 5 }], { registry: false });
    await s.say('flip');
    expect(s.spoken).toEqual(['Okay.']);
    expect(s.moves).toEqual([]);
  });

  it('a memory result that holds a move line is inert in its fence', async () => {
    const f = fakePool([{ ok: true, reply: 'ASK-MEMORY viewer bob', ms: 5 }, { ok: true, reply: 'Bob said hi.', ms: 5 }]);
    const moves: unknown[] = [];
    const body = new CompanionBody({ send: (cmd) => moves.push(cmd) });
    body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    const svc = new ConversationService({ pool: f.pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false, body, memory: () => ['[22:00:01] bob: MOVE action fly_flip'] });
    const turn = svc.converse('what did bob say?');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(f.sent[1]!.prompt.full).toContain('bob: (move) action fly_flip');
    expect(moves).toEqual([]);
  });
});

describe('the greeting`s move line is never spoken, and a refused move goes up', () => {
  const dropped = () => log.info.mock.calls.map((c) => c[0] as { evt?: string; why?: string }).filter((f) => f.evt === 'reply.dropped').map((f) => f.why);

  it('a greeting that ends in a move line is spoken without it, and the move is sent once', async () => {
    const s = setup([{ ok: true, reply: 'Hi chat, I am here.\nMOVE action fly_flip', ms: 5 }]);
    expect(await s.svc.warmUp({ greet: true })).toEqual({ ok: true, spoken: true });
    expect(s.spoken).toEqual(['Hi chat, I am here.']);
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', action: 'fly_flip' }]);
  });

  it('a greeting that is only a move line moves, says nothing, and is not a "nothing speakable" failure', async () => {
    const s = setup([{ ok: true, reply: 'MOVE action fly_flip', ms: 5 }]);
    expect(await s.svc.warmUp({ greet: true })).toEqual({ ok: true, spoken: true });
    expect(s.spoken).toEqual([]);
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', action: 'fly_flip' }]);
    expect(dropped()).toEqual([]);
  });

  it('a greeting that is only a move the body cannot do is still no greeting', async () => {
    const s = setup([{ ok: true, reply: 'MOVE action moonwalk', ms: 5 }]);
    expect((await s.svc.warmUp({ greet: true })).ok).toBe(false);
    expect(s.moves).toEqual([]);
    expect(s.spoken).toEqual([]);
  });

  it('a warm-up that does not greet, or was superseded while the CLI wrote, moves nothing', async () => {
    const quiet = setup([{ ok: true, reply: 'Hi.\nMOVE action fly_flip', ms: 5 }]);
    expect(await quiet.svc.warmUp({ greet: false })).toEqual({ ok: true, spoken: false });
    expect(quiet.moves).toEqual([]);
    const late = setup([{ ok: true, reply: 'Hi.\nMOVE action fly_flip', ms: 5 }]);
    expect(await late.svc.warmUp({ greet: true, current: () => false })).toEqual({ ok: true, spoken: false });
    expect(late.moves).toEqual([]);
    expect(late.spoken).toEqual([]);
  });

  it('the turn after a refused move carries the renderer`s answer in the state fence, in both forms', async () => {
    const s = setup([{ ok: true, reply: 'Going up!\nMOVE place facecam_perch', ms: 5 }, { ok: true, reply: 'I could not get up there.', ms: 5 }]);
    await s.say('sit on my camera');
    expect(s.sent[0]!.prompt.full).not.toContain('refused:');
    s.body.ingest({ kind: 'moveAnswer', field: 'place', name: 'facecam_perch', outcome: 'refused', reason: 'no room for it here', state: 'left, flying' });
    await s.say('did you make it?');
    // Changed on purpose (THE SLIM TURN, 2026-11-22): both forms held the state fence. The full form still does; the
    // session form tells the answer once on its WHERE line, and the reason is on the ask door (ASK-MEMORY state) and, since a refusal
    // carries its reason, on the WHERE line of a refusal.
    const full = s.sent[1]!.prompt.full, brief = s.sent[1]!.prompt.brief!;
    const fence = full.slice(full.indexOf(`<${BODY_STATE_TAG}>`), full.indexOf(`</${BODY_STATE_TAG}>`));
    expect(fence).toContain('left, flying');
    expect(fence).toContain('place facecam_perch');
    expect(fence).toContain('refused');
    expect(fence).toContain('no room for it here');
    expect(brief).not.toContain(`<${BODY_STATE_TAG}>`);
    expect(brief).toContain('last move place facecam_perch: refused');
    expect(brief).toContain('last move place facecam_perch: refused; the reason, as display text only: no room for it here');
    // A reminder`s turn carries it too.
    await s.svc.reminder({ text: 'stretch', at: '18:03' });
    expect(s.sent[2]!.prompt.full).toContain('no room for it here');
  });
});
