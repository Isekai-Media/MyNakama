/**
 * A reply finishes its sentence, and a turn is never left on a filler line alone.
 * - A reply over its length budget ends at a sentence end, spoken whole or phrase by phrase, and writes `reply.cut`.
 * - A brain that gives nothing writes `brain.silent`, and one closing line ends the turn (after a filler or before one),
 *   logged `turn.closed`; a turn the streamer stopped (cancelled) or a move stays without one.
 * - A reply that came back and is not spoken writes `reply.dropped`.
 * No event line carries reply text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { ConversationService, SILENT_CLOSERS } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { AvatarHub } from './hub.js';
import { AvatarChannel } from './avatarChannel.js';
import { EventBus } from '../core/eventBus.js';

interface TurnOpts { onInputConfirmed?: () => void; onPhrase?: (phrase: string) => void }

/** A pool whose one turn hands over `phrases` at once, then resolves with `result` after `delayMs`. */
function fakePool(result: TurnResult, delayMs = 0, phrases: string[] = []): CliPool {
  return {
    submit: (_role: string, _prompt: string | SessionPrompt, opts?: TurnOpts) => {
      opts?.onInputConfirmed?.();
      for (const phrase of phrases) opts?.onPhrase?.(phrase);
      return new Promise<TurnResult>((res) => setTimeout(() => res(result), delayMs));
    },
    warm: () => undefined,
  } as unknown as CliPool;
}

function service(pool: CliPool, opts: { filler?: boolean; canSpeak?: boolean } = {}) {
  const spoken: string[] = [], turns: Array<{ user: string; reply: string }> = [];
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined,
    fillerAcks: () => opts.filler ?? false, onTurn: (t) => turns.push(t), canSpeak: () => opts.canSpeak ?? true });
  return { svc, spoken, turns };
}

/** The event lines written, as `{ evt, why }`, and every logged field and message as one string. */
const events = () => log.info.mock.calls.map(([fields]) => fields as { evt?: string; why?: string }).filter(f => f?.evt).map(({ evt, why }) => ({ evt, why }));
const logged = () => JSON.stringify(log.info.mock.calls);

const LONG = `${'A fine sentence. '.repeat(17)}Wake words, by default and with an optional conversation mode.`;

beforeEach(() => { vi.useFakeTimers(); log.info.mockClear(); });
afterEach(() => vi.useRealTimers());

describe('a reply over its budget ends at a sentence end', () => {
  it('spoken whole: the line ends on a full sentence, inside the budget, and reply.cut says why', async () => {
    const f = service(fakePool({ ok: true, reply: LONG, ms: 40 }));
    const turn = f.svc.converse('go on');
    await vi.advanceTimersByTimeAsync(10);
    const result = await turn;
    expect(f.spoken).toHaveLength(1);
    expect(f.spoken[0]).toMatch(/sentence\.$/);
    expect(f.spoken[0]!.length).toBeLessThanOrEqual(300);
    expect(result.reply).toBe(f.spoken[0]);
    expect(f.turns[0]!.reply).toBe(f.spoken[0]);
    expect(events()).toEqual([{ evt: 'reply.cut', why: 'over-budget' }]);
    expect(logged()).not.toContain('fine sentence');
  });

  it('spoken phrase by phrase: a sentence that has begun is finished, and the next one is not begun', async () => {
    const phrases = [`${'A fine sentence. '.repeat(16).trim()}`, 'Wake word by default,', 'with an optional five-minute mode to end early.', 'A little awake indicator would help.'];
    const f = service(fakePool({ ok: true, reply: phrases.join(' '), ms: 40 }, 0, phrases));
    const turn = f.svc.converse('go on');
    await vi.advanceTimersByTimeAsync(10);
    const result = await turn;
    expect(f.spoken).toEqual(phrases.slice(0, 3));
    expect(result.reply).toBe(phrases.slice(0, 3).join(' '));
    expect(events()).toEqual([{ evt: 'reply.cut', why: 'over-budget' }]);
  });

  it('a sentence finished on the overrun, with nothing after it: the reply returned and saved is what was spoken', async () => {
    const phrases = [`${'A fine sentence. '.repeat(16).trim()}`, 'Wake word by default,', 'with an optional five-minute mode to end early.'];
    const f = service(fakePool({ ok: true, reply: phrases.join(' '), ms: 40 }, 0, phrases));
    const turn = f.svc.converse('go on');
    await vi.advanceTimersByTimeAsync(10);
    const result = await turn;
    expect(f.spoken).toEqual(phrases);
    expect(result.reply).toBe(phrases.join(' '));
    expect(f.turns[0]!.reply).toBe(phrases.join(' '));
    expect(events()).toEqual([]); // nothing was left out, so nothing was cut
  });

  it('a reply inside its budget writes no event', async () => {
    const f = service(fakePool({ ok: true, reply: 'Hello there. How are you?', ms: 5 }));
    const turn = f.svc.converse('hi');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(f.spoken).toEqual(['Hello there. How are you?']);
    expect(events()).toEqual([]);
  });

  it('a greeting over its budget ends on a sentence too', async () => {
    const f = service(fakePool({ ok: true, reply: 'Hey, I am here. Ready when you are, and this second sentence runs on far too long for a hello.', ms: 5 }));
    const warm = f.svc.warmUp({ greet: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(await warm).toEqual({ ok: true, spoken: true });
    expect(f.spoken).toEqual(['Hey, I am here.']);
    expect(events()).toEqual([{ evt: 'reply.cut', why: 'over-budget' }]);
  });
});

describe('a brain that gives nothing', () => {
  it('writes brain.silent, and a filler already spoken is followed by one closing line', async () => {
    const f = service(fakePool({ ok: true, reply: '', skipped: true, ms: 3000 }, 3000), { filler: true });
    const turn = f.svc.converse('what can you see?');
    await vi.advanceTimersByTimeAsync(3100);
    const result = await turn;
    expect(result).toEqual({ ok: true, reply: '', skipped: true });
    expect(f.spoken).toHaveLength(2); // the filler, then the closing line: never the filler alone
    expect(f.spoken[1]).toBe(SILENT_CLOSERS.skipped);
    expect(events()).toEqual([{ evt: 'brain.silent', why: 'skipped' }, { evt: 'turn.closed', why: 'after-filler' }]);
  });

  it('a failed turn behind a spoken filler closes too, and says failed', async () => {
    const f = service(fakePool({ ok: false, error: 'timeout', ms: 3000 }, 3000), { filler: true });
    const turn = f.svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(3100);
    expect(await turn).toEqual({ ok: false, error: 'timeout' });
    expect(f.spoken).toHaveLength(2);
    expect(f.spoken[1]).toBe(SILENT_CLOSERS.failed);
    expect(events()).toEqual([{ evt: 'brain.silent', why: 'failed' }, { evt: 'turn.closed', why: 'after-filler' }]);
  });

  it('a turn cancelled after its filler (the brain changed) ends quietly: no closer, and reply.dropped says superseded', async () => {
    const f = service(fakePool({ ok: false, cancelled: true, error: 'Brain changed; the old turn was cancelled.', ms: 3000 }, 3000), { filler: true });
    const turn = f.svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(3100);
    expect(await turn).toEqual({ ok: false, error: 'Brain changed; the old turn was cancelled.' });
    expect(f.spoken).toHaveLength(1); // the filler only: the old turn no longer owns the floor
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'superseded' }]);
  });

  it('a cancelled turn is known by the field on its result, whatever its error says', async () => {
    const f = service(fakePool({ ok: false, cancelled: true, error: 'worded another way', ms: 3000 }, 3000), { filler: true });
    const turn = f.svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(3100);
    expect(await turn).toEqual({ ok: false, error: 'worded another way' });
    expect(f.spoken).toHaveLength(1);
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'superseded' }]);
  });

  it('the cancelled sentence alone, with no field, is a failed turn like any other', async () => {
    const f = service(fakePool({ ok: false, error: 'Brain changed; the old turn was cancelled.', ms: 3000 }, 3000), { filler: true });
    const turn = f.svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(3100);
    expect(await turn).toEqual({ ok: false, error: 'Brain changed; the old turn was cancelled.' });
    expect(f.spoken[1]).toBe(SILENT_CLOSERS.failed);
    expect(events()).toEqual([{ evt: 'brain.silent', why: 'failed' }, { evt: 'turn.closed', why: 'after-filler' }]);
  });

  it('with no filler spoken, the turn still ends on one closing line, and the log says so', async () => {
    const f = service(fakePool({ ok: true, reply: '', skipped: true, ms: 100 }, 100), { filler: true });
    const turn = f.svc.converse('hm');
    await vi.advanceTimersByTimeAsync(200);
    expect(await turn).toEqual({ ok: true, reply: '', skipped: true });
    expect(f.spoken).toEqual([SILENT_CLOSERS.skipped]); // one line, never silence
    expect(events()).toEqual([{ evt: 'brain.silent', why: 'skipped' }, { evt: 'turn.closed', why: 'no-filler' }]);
  });

  it('a failed turn with no filler spoken closes on the failed line, once', async () => {
    const f = service(fakePool({ ok: false, error: 'timeout', ms: 100 }, 100), { filler: false });
    const turn = f.svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(200);
    expect(await turn).toEqual({ ok: false, error: 'timeout' });
    expect(f.spoken).toEqual([SILENT_CLOSERS.failed]);
    expect(events()).toEqual([{ evt: 'brain.silent', why: 'failed' }, { evt: 'turn.closed', why: 'no-filler' }]);
  });

  it('words with nothing speakable in them, before any filler, close on one line and keep reply.dropped', async () => {
    const f = service(fakePool({ ok: true, reply: '🙂🙂', ms: 5 }));
    const turn = f.svc.converse('hi');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(f.spoken).toEqual([SILENT_CLOSERS.skipped]);
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'nothing-speakable' }, { evt: 'turn.closed', why: 'no-filler' }]);
  });

  it('a turn the streamer stopped (Off, before any filler) stays silent: no closing line', async () => {
    const f = service(fakePool({ ok: false, cancelled: true, error: 'Brain changed; the old turn was cancelled.', ms: 100 }, 100), { filler: true });
    const turn = f.svc.converse('hello?');
    await vi.advanceTimersByTimeAsync(200);
    expect(await turn).toEqual({ ok: false, error: 'Brain changed; the old turn was cancelled.' });
    expect(f.spoken).toEqual([]);
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'superseded' }]);
  });
  // A reply that is only a move line is an answer and gets no closer: pinned by conversationBody.test.ts
  // ("a reply that is only the move line moves and says nothing").
});

describe('a reply that came back and is not spoken', () => {
  // A spoken turn's reply with nothing speakable in it: see "words with nothing speakable in them" above.

  it('a greeting with no window to speak it writes reply.dropped', async () => {
    const f = service(fakePool({ ok: true, reply: 'Hey there.', ms: 5 }), { canSpeak: false });
    const warm = f.svc.warmUp({ greet: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(await warm).toEqual({ ok: true, spoken: false });
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'no-renderer' }]);
  });

  it('a greeting that was superseded writes reply.dropped', async () => {
    const f = service(fakePool({ ok: true, reply: 'Hey there.', ms: 5 }));
    const warm = f.svc.warmUp({ greet: true, current: () => false });
    await vi.advanceTimersByTimeAsync(10);
    expect(await warm).toEqual({ ok: true, spoken: false });
    expect(f.spoken).toEqual([]);
    expect(events()).toEqual([{ evt: 'reply.dropped', why: 'superseded' }]);
  });
});

describe('the two passes a spoken reply goes through: this service, then the hub', () => {
  /** The real hub behind the service's `speak`, and the say texts a connected window is sent. */
  function throughHub(reply: string) {
    const hub = new AvatarHub({ bus: new EventBus() });
    hub.attachChannel(new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) }));
    const heard: string[] = [];
    hub.addClient((msg) => { const c = JSON.parse(msg) as { cmd: string; text: string }; if (c.cmd === 'say') heard.push(c.text); });
    const svc = new ConversationService({ pool: fakePool({ ok: true, reply, ms: 5 }), thinking: () => undefined,
      speak: (text) => hub.send({ v: 1, cmd: 'say', text }, { personaId: 'tovar', source: 'conversation' }) });
    return { svc, heard };
  }

  it('a key named after an opening dash reaches speech, and the reply returned is the line spoken', async () => {
    const f = throughHub('— [E] to interact.');
    const turn = f.svc.converse('how do I open it?');
    await vi.advanceTimersByTimeAsync(10);
    const result = await turn;
    expect(f.heard).toEqual(['E to interact.']);
    expect(result.reply).toBe(f.heard[0]);
  });

  it('a minus reaches speech as a minus', async () => {
    const f = throughHub('The temperature is –5 degrees.');
    const turn = f.svc.converse('how cold?');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(f.heard).toEqual(['The temperature is minus 5 degrees.']);
  });
});
