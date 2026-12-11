/** The loop in wake mode (wake word design §C). The mic and the daemon are fakes: finals are spoken into the
 *  loop by hand, and every send is a recorded call. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_MAX_MS, FOLLOW_UP_MS, FOLLOW_UP_WINDOW_SENTENCE } from '@nakama/contracts/brain';
import type { HeardBody } from '@nakama/contracts/events';
import { ConversationLoop, SELF_SPEECH_TAIL_MS, type ConverseOutcome, type TalkView } from './conversationLoop.ts';
import type { SttCallbacks, SttProvider } from '../avatar/speech/stt.ts';
import type { WakeConfig } from '../voice/wakeConfig.ts';

const DRAGGY: WakeConfig = { names: ['Draggy'] };
const SILENCE = 800;

function fakeStt() {
  let cb: SttCallbacks = {};
  const stt = {
    id: 'fake', isAvailable: () => true,
    start(c: SttCallbacks = {}) { cb = c; }, stop() {}, dispose() {},
    partial: (t: string) => cb.onPartial?.(t),
    voice: (on: boolean) => cb.onVoice?.(on),
    final: (t: string, trace?: string) => (trace ? cb.onFinal?.(t, trace) : cb.onFinal?.(t)),
  };
  return stt as typeof stt & SttProvider;
}

function mkLoop(replies: ConverseOutcome[] = []) {
  const stt = fakeStt(), views: TalkView[] = [];
  const plain: string[][] = [], heard: HeardBody[] = [];
  const woken: { text: string; wake: unknown; trace?: string }[] = [];
  const next = () => replies.shift() ?? { ok: true, reply: 'On it.' };
  const loop = new ConversationLoop({
    stt,
    converse: async (...args) => { plain.push(args.filter((a): a is string => a !== undefined)); return next(); },
    speaking: async () => ({ speaking: false, queued: 0 }),
    warm: () => {},
    silenceMs: async () => SILENCE,
    onChange: v => views.push(v),
    wake: {
      heard: async body => { heard.push(body); },
      converse: async (text, wake, trace) => { woken.push({ text, wake, ...(trace ? { trace } : {}) }); return next(); },
    },
  });
  return { loop, stt, plain, heard, woken, views, last: () => views.at(-1)! };
}

/** Say one sentence, then let the silence pass so a collected ask is sent. */
async function say(t: ReturnType<typeof mkLoop>, text: string) { t.stt.final(text); await vi.advanceTimersByTimeAsync(SILENCE); }
/** The reply plays and ends: the mouth goes quiet, the reverb grace and the self-speech tail pass. */
const replyEnds = () => vi.advanceTimersByTimeAsync(SELF_SPEECH_TAIL_MS + 1000);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => vi.useRealTimers());

describe('wake off: today\'s path, byte for byte', () => {
  it('PIN: with no wake config every thought goes to the plain converse exactly as before, and nothing is saved as heard', async () => {
    const t = mkLoop();
    t.loop.start(false, null);
    await vi.advanceTimersByTimeAsync(0);
    t.stt.final('hey dragon'); t.stt.final('how are you', 't-0123456789ab');
    await vi.advanceTimersByTimeAsync(SILENCE);
    expect(t.plain).toEqual([['hey dragon how are you', 't-0123456789ab']]);
    expect(t.heard).toEqual([]); expect(t.woken).toEqual([]);
    expect(t.views.every(v => !('wake' in v))).toBe(true);
  });
});

describe('wake on', () => {
  async function on(replies: ConverseOutcome[] = []) {
    const t = mkLoop(replies);
    t.loop.start(false, DRAGGY);
    await vi.advanceTimersByTimeAsync(0);
    return t;
  }

  it('starting in wake mode never publishes an off view (the owner would read it as the mic closing)', async () => {
    const t = await on();
    expect(t.views.map(v => v.state)).not.toContain('off');
    expect(t.views[0]).toMatchObject({ state: 'listening', wake: 'waiting' });
  });

  it('a sentence with no call is saved as heard (asleep) and nothing is sent', async () => {
    const t = await on();
    expect(t.last().wake).toBe('waiting');
    await say(t, 'so chat, what do you think about the raid');
    expect(t.heard).toEqual([{ id: expect.any(String), text: 'so chat, what do you think about the raid', heardAt: 1_000_000, reason: 'asleep' }]);
    expect(t.plain).toEqual([]); expect(t.woken).toEqual([]);
    expect(t.last().wake).toBe('waiting');
  });

  it('a wake sends the ask with its context: the heard sentences of the last 30 s, oldest first', async () => {
    const t = await on();
    await say(t, 'this one is too old');
    await vi.advanceTimersByTimeAsync(10_000);
    await say(t, 'we need the blue door');
    await vi.advanceTimersByTimeAsync(10_000);
    await say(t, 'chat says left');
    await vi.advanceTimersByTimeAsync(9_000);
    t.stt.final('Hey Draggy, which key opens it?', 't-0123456789ab');
    expect(t.last().wake).toBe('heard');
    await vi.advanceTimersByTimeAsync(SILENCE);
    const rows = t.heard;
    expect(rows.map(r => r.text)).toEqual(['this one is too old', 'we need the blue door', 'chat says left']);
    expect(t.woken).toEqual([{
      text: 'Hey Draggy, which key opens it?', trace: 't-0123456789ab',
      wake: { id: expect.any(String), contextIds: [rows[1]!.id, rows[2]!.id] },
    }]);
    expect(t.plain).toEqual([]);
  });

  it('the name anywhere: the WHOLE named sentence is the ask, nothing of it is split off as heard (D2)', async () => {
    const t = await on();
    await say(t, 'okay chat one sec. Draggy fly up');
    expect(t.heard).toEqual([]);
    expect(t.woken[0]).toMatchObject({ text: 'okay chat one sec. Draggy fly up', wake: { contextIds: [] } });
  });

  it('PIN (22:41): "Let\'s go hey <name> go to sleep" and "<name> go to sleep" are each sent, woken', async () => {
    const t = await on([{ ok: true, reply: 'Night.' }, { ok: true, reply: 'Night.' }]);
    await say(t, "Let's go hey Draggy go to sleep");
    await replyEnds();
    await say(t, 'Draggy go to sleep');
    expect(t.woken.map(w => w.text)).toEqual(["Let's go hey Draggy go to sleep", 'Draggy go to sleep']);
    expect(t.heard).toEqual([]);
  });

  it('a bare call waits for the ask in the next sentence and sends them as one', async () => {
    const t = await on();
    t.stt.final('Hey Draggy!');
    await vi.advanceTimersByTimeAsync(SILENCE * 2);
    expect(t.woken).toEqual([]);
    expect(t.last().wake).toBe('heard');
    await say(t, 'fly to the top right');
    expect(t.woken.map(w => w.text)).toEqual(['Hey Draggy! fly to the top right']);
  });

  it('a cancel sends nothing and is saved as heard (cancel)', async () => {
    const t = await on();
    await say(t, 'hey Draggy fly up never mind');
    expect(t.woken).toEqual([]); expect(t.plain).toEqual([]);
    expect(t.heard.map(r => [r.text, r.reason])).toEqual([['hey Draggy fly up never mind', 'cancel']]);
    expect(t.last().wake).toBe('waiting');
  });

  it('PIN: a cancel arriving as the next sentence, with no mark, takes the whole ask back', async () => {
    const t = await on();
    t.stt.final('hey Draggy delete the note about tea');
    await vi.advanceTimersByTimeAsync(SILENCE / 2);
    await say(t, 'uh never mind');
    expect(t.woken).toEqual([]);
    expect(t.heard.map(r => [r.text, r.reason])).toEqual([['hey Draggy delete the note about tea uh never mind', 'cancel']]);
  });
});

describe('the follow-up window (the pin: only on asked)', () => {
  async function asked(reply: ConverseOutcome) {
    const t = mkLoop([reply]);
    t.loop.start(false, DRAGGY);
    await vi.advanceTimersByTimeAsync(0);
    await say(t, 'Hey Draggy, delete my anime tracker');
    await replyEnds();
    return t;
  }

  it('PIN: an asked reply opens the window; one sentence with no wake phrase is sent, then it waits again', async () => {
    const t = await asked({ ok: true, reply: 'Are you sure you want to delete your anime tracker?', asked: true });
    expect(t.last().wake).toBe('listening');
    await say(t, 'yes do it');
    expect(t.woken.map(w => [w.text, w.wake])).toEqual([['Hey Draggy, delete my anime tracker', expect.anything()], ['yes do it', undefined]]);
    await replyEnds();
    expect(t.last().wake).toBe('waiting');
    await say(t, 'that was easy chat');
    expect(t.woken).toHaveLength(2);
    expect(t.heard.at(-1)).toMatchObject({ text: 'that was easy chat', reason: 'asleep' });
  });

  it('PIN: a question mark alone never opens it', async () => {
    const t = await asked({ ok: true, reply: 'Done. Anything else?' });
    expect(t.last().wake).toBe('waiting');
    await say(t, 'yes do it');
    expect(t.woken).toHaveLength(1);
    expect(t.heard.at(-1)).toMatchObject({ text: 'yes do it', reason: 'asleep' });
  });

  it('it opens only once the mouth is quiet and the 2 s self-speech tail has passed', async () => {
    const t = mkLoop([{ ok: true, reply: 'Sure?', asked: true }]);
    t.loop.start(false, DRAGGY);
    await vi.advanceTimersByTimeAsync(0);
    await say(t, 'Hey Draggy, delete it');
    await vi.advanceTimersByTimeAsync(1000); // quiet, listening again, but inside the tail
    expect(t.last().wake).toBe('waiting');
    await vi.advanceTimersByTimeAsync(SELF_SPEECH_TAIL_MS);
    expect(t.last().wake).toBe('listening');
  });

  it('it ends after FOLLOW_UP_MS with nothing heard and goes back to waiting', async () => {
    const t = await asked({ ok: true, reply: 'Sure?', asked: true });
    expect(t.last().wake).toBe('listening');
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS);
    expect(t.last().wake).toBe('waiting');
    await say(t, 'yes');
    expect(t.woken).toHaveLength(1);
  });

  it('a cancel inside the window sends nothing and closes it', async () => {
    const t = await asked({ ok: true, reply: 'Sure?', asked: true });
    await say(t, 'no never mind');
    expect(t.woken).toHaveLength(1);
    expect(t.heard.at(-1)).toMatchObject({ text: 'no never mind', reason: 'cancel' });
    expect(t.last().wake).toBe('waiting');
  });

  it('a new call inside the window is a wake, with its context', async () => {
    const t = await asked({ ok: true, reply: 'Sure?', asked: true });
    await say(t, 'Draggy fly up');
    expect(t.woken.at(-1)).toMatchObject({ text: 'Draggy fly up', wake: { id: expect.any(String) } });
  });
});

describe('the pause (D3): the ask is sent only after the mic hears no voice for the silence, nothing before', () => {
  async function on() {
    const t = mkLoop();
    t.loop.start(false, DRAGGY);
    await vi.advanceTimersByTimeAsync(0);
    return t;
  }
  /** One spoken thought as the real mic delivers it: voice on, voice off, then its final a little later. */
  async function speak(t: ReturnType<typeof mkLoop>, text: string, finalAfterMs = 300) {
    t.stt.voice(true); t.stt.voice(false);
    await vi.advanceTimersByTimeAsync(finalAfterMs);
    t.stt.final(text);
  }

  it('PIN (22:40): a thinking pause shorter than the silence, mid-request, never sends the half-ask', async () => {
    const t = await on();
    await speak(t, "Draggy, what's today's");
    await vi.advanceTimersByTimeAsync(SILENCE / 2);
    t.stt.voice(true); // he goes on before the pause is over
    await vi.advanceTimersByTimeAsync(SILENCE * 4); // a long second thought, still speaking
    expect(t.woken).toEqual([]);
    t.stt.voice(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(t.woken).toEqual([]); // its final is still owed
    t.stt.final('date?');
    await vi.advanceTimersByTimeAsync(SILENCE);
    expect(t.woken.map(w => w.text)).toEqual(["Draggy, what's today's date?"]);
  });

  it('the pause is measured from the end of the voice, not from when the final arrived', async () => {
    const t = await on();
    await speak(t, 'Draggy fly up', 600);
    await vi.advanceTimersByTimeAsync(SILENCE - 600);
    expect(t.woken.map(w => w.text)).toEqual(['Draggy fly up']);
  });

  it('voice heard after the named sentence holds the ask even with no partial yet', async () => {
    const t = await on();
    await speak(t, 'Draggy, tell chat about');
    await vi.advanceTimersByTimeAsync(100);
    t.stt.voice(true);
    await vi.advanceTimersByTimeAsync(SILENCE * 3);
    expect(t.woken).toEqual([]);
  });

  it('a run-on ask is sent anyway at ASK_MAX_MS (60 s, ruled)', async () => {
    expect(ASK_MAX_MS).toBe(60_000);
    const t = await on();
    await speak(t, 'Draggy, listen to this');
    t.stt.voice(true);
    await vi.advanceTimersByTimeAsync(ASK_MAX_MS - 1000);
    expect(t.woken).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.woken.map(w => w.text)).toEqual(['Draggy, listen to this']);
  });

  it('talk with no name still waits for nothing: it is saved as heard and never sent', async () => {
    const t = await on();
    await speak(t, 'the boss is next');
    await vi.advanceTimersByTimeAsync(SILENCE);
    expect(t.woken).toEqual([]);
    expect(t.heard.map(r => r.text)).toEqual(['the boss is next']);
  });
});

/** A streamer's lines at their times, written for the test with the shapes the ears deliver: the name mid-sentence,
 *  a bare "Uh yes", a clipped "Yes at", a long answer. */
const SESSION_LINES: Readonly<Record<string, string>> = {
  '17:45:13': "Doing pretty good. Um, what's your favorite color",
  '17:45:28': 'Nice nice and then what about your favorite toy',
  '17:47:24': "Um, let's see Toddy create a note for today's stream. Um, we're gonna be playing Tile Garden",
  '17:47:42': "Well I think you should create a note for just the stream today and then inside we'll kind of note, you know, we'll start with a grade and then we'll think about the things we want to try next",
  '17:48:15': 'Now I have to say Toddy, yeah create a a note for it just for today though um a general note',
  '17:48:28': 'Uh yes',
  '17:49:04': 'Toddy, it was a Tile Grove Tile Garden update the note',
  '17:49:20': 'Yes, update the note',
  '17:49:44': "Um Toddy add to the streaming note today that we'll be vibe coding as well",
  '17:49:53': 'Yes at',
};

describe('the follow-up window, a streamer session replayed', () => {
  const TOVAR: WakeConfig = { names: ['Tovar', 'Toddy'] };
  const line = (at: string) => SESSION_LINES[at]!;
  /** One spoken thought as the real mic delivers it: voice on, `speakMs` of speech, voice off, its final 300 ms later. */
  async function speak(t: ReturnType<typeof mkLoop>, text: string, speakMs = 1000) {
    t.stt.voice(true);
    await vi.advanceTimersByTimeAsync(speakMs);
    t.stt.voice(false);
    await vi.advanceTimersByTimeAsync(300);
    t.stt.final(text);
    await vi.advanceTimersByTimeAsync(SILENCE);
  }
  async function after(reply: ConverseOutcome, call: string) {
    const t = mkLoop([reply]);
    t.loop.start(false, TOVAR);
    await vi.advanceTimersByTimeAsync(0);
    await speak(t, call);
    await replyEnds();
    return t;
  }

  it('the window in one sentence, in the app\'s own words, follows the one length', () => {
    expect(FOLLOW_UP_MS).toBe(8_000);
    expect(FOLLOW_UP_WINDOW_SENTENCE).toBe('After your companion asks you something or waits for your yes, start answering within 8 seconds of it going quiet and it hears you without its name.');
  });

  it('17:48:28 "Uh yes" after "The note is awaiting your spoken yes" (the daemon now answers asked: the parked yes) is heard', async () => {
    const t = await after({ ok: true, reply: 'Of course, a general note for today\'s stream. The note is awaiting your spoken yes; it hasn\'t been saved yet.', asked: true }, line('17:48:15'));
    await vi.advanceTimersByTimeAsync(2000);
    await speak(t, line('17:48:28'), 600);
    expect(t.woken.map(w => w.text)).toEqual([line('17:48:15'), 'Uh yes']);
  });

  it('17:49:20 "Yes, update the note" and 17:49:53 "Yes at" are still heard', async () => {
    const a = await after({ ok: true, reply: 'Tile Garden, got it. Shall I correct today\'s note to that title?', asked: true }, line('17:49:04'));
    await speak(a, line('17:49:20'));
    expect(a.woken.at(-1)!.text).toBe('Yes, update the note');
    const b = await after({ ok: true, reply: 'Shall I add that we\'ll be vibe coding as well?', asked: true }, line('17:49:44'));
    await speak(b, line('17:49:53'), 500);
    expect(b.woken.at(-1)!.text).toBe('Yes at');
  });

  it('RED 17:47:42: a long answer BEGUN inside the window and finished after it is heard', async () => {
    const t = await after({ ok: true, reply: 'Shall I save a note for today\'s stream saying we\'re going to play Tile Garden?', asked: true }, line('17:47:24'));
    await vi.advanceTimersByTimeAsync(3000); // he starts answering 3 s into the window
    await speak(t, line('17:47:42'), 10_000); // ten seconds of answer: it ends 5 s after the window would have closed
    expect(t.woken.map(w => w.text)).toEqual([line('17:47:24'), line('17:47:42')]);
    expect(t.last().wake).not.toBe('listening');
  });

  it('a sentence begun AFTER the window closed stays asleep', async () => {
    const t = await after({ ok: true, reply: 'Shall I save it?', asked: true }, line('17:47:24'));
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS + 500);
    expect(t.last().wake).toBe('waiting');
    await speak(t, line('17:47:42'));
    expect(t.woken).toHaveLength(1);
    expect(t.heard.at(-1)).toMatchObject({ reason: 'asleep' });
  });

  it('a held window closes on a filler-only final, and never outlives a run-on ask when no final comes', async () => {
    const t = await after({ ok: true, reply: 'Shall I save it?', asked: true }, line('17:47:24'));
    await vi.advanceTimersByTimeAsync(1000);
    t.stt.voice(true); // begun inside the window, still speaking when its time is up
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS);
    expect(t.last().wake).toBe('listening'); // held for this answer's final
    t.stt.voice(false);
    await vi.advanceTimersByTimeAsync(300);
    t.stt.final('um');
    expect(t.last().wake).toBe('waiting');
    await speak(t, 'yes save it');
    expect(t.woken).toHaveLength(1);
    const u = await after({ ok: true, reply: 'Shall I save it?', asked: true }, line('17:47:24'));
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS - 3000);
    u.stt.voice(true); u.stt.voice(false); // its final is owed, and never comes
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS);
    expect(u.last().wake).toBe('listening'); // held for the owed final
    await vi.advanceTimersByTimeAsync(ASK_MAX_MS);
    expect(u.last().wake).toBe('waiting');
  });

  it('17:45:28 "what about your favorite toy" after "I\'d pick a deep blue…" (asked nothing) stays asleep', async () => {
    const t = await after({ ok: true, reply: 'I\'d pick a deep blue, like the glow of a magic circle before a spell takes shape.' }, line('17:45:13').replace('Doing pretty good.', 'Toddy, doing pretty good.'));
    await speak(t, line('17:45:28'));
    expect(t.woken).toHaveLength(1);
    expect(t.heard.at(-1)).toMatchObject({ text: line('17:45:28'), reason: 'asleep' });
  });
});
