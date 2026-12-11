/**
 * ONE EXIT FOR SPOKEN TEXT. The live re-run on
 * 06f473aa heard the companion say "…go ahead? ASKED" on the result turn: the third ASKED defect of the night, each on
 * a different turn kind that built its spoken text around the strip. The ruling: every string `conversation.ts` hands
 * to the voice passes ONE function (`spokenExit`) that takes the control lines off (a trailing or standalone ASKED,
 * any SKILL line) before it is cleaned and fitted; asked counts only on a turn the streamer opened by voice.
 *
 * Two pins hold it, and neither can pass silently when a new speak site skips the exit:
 * - BEHAVIOUR: every turn kind the file has (spoken whole, spoken in phrases, the follow-ups, greeting, reminder,
 *   helper result, chat, event) is driven with a reply ending `…?\nASKED` and one ending on a SKILL line, through the
 *   real `ReplyDecoder`, and nothing spoken (or returned to be spoken) holds either word.
 * - STRUCTURE: the source of `conversation.ts` calls `this.deps.speak(` exactly once (inside `voice`, which runs the
 *   exit), and `sanitizeSpoken(` exactly once (inside the exit); every `fitSpoken(` is handed the exit's text. A new
 *   site that speaks or cleans on its own changes those counts and fails here, whatever its turn kind.
 *
 * RED FIRST on 06f473aa: result, reminder, event (and chat, greeting) speak the word; the structure pin fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../core/logger.js', () => ({ logger: log }));

import { DATA_ANSWER_TAG } from '@nakama/contracts/brain';
import { DATA_SEAT } from '@nakama/contracts/skillBook';
import { NOTES_JOB_CALL } from '@nakama/contracts/secondBrain';
import { ConversationService, spokenExit } from './conversation.js';
import type { CliPool, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';
import { BrainBus, TurnGate, type ResultLines } from '../brain/bus.js';
import { ReplyDecoder } from '../personas/decoder.js';

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
const CONTROL = /\bASKED\b|\bSKILL\b|notes_job|ask_chat/;

/** The Brain's answer as the pool settles it: the decoder's folded `text` as the reply, its `lines` beside it. */
function decoded(answer: string): Promise<TurnResult> {
  return new Promise((resolve) => {
    const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => resolve({ ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5, form: 'full' }) });
    d.feed(`\n${answer}\n`);
    d.dispose();
  });
}
const reply = (words: string) => `🎤 Reply:\n${words}\n🎤 End`;

type Turn = { answer: string; phrases?: string[] };

function world(turns: Turn[], opts: { results?: ResultLines[] } = {}) {
  const spoken: string[] = [];
  let i = 0;
  const pool = {
    submit: (_role: string, _prompt: unknown, o?: { onPhrase?: (p: string) => void }) => {
      const turn = turns[i++];
      if (!turn) return Promise.resolve<TurnResult>({ ok: true, reply: 'Okay.', ms: 1, form: 'full' });
      for (const p of turn.phrases ?? []) o?.onPhrase?.(p);
      return decoded(turn.answer);
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: MARKERS.openMarker, close: MARKERS.closeMarker, skip: MARKERS.skipMarker }),
  } as unknown as CliPool;
  const bus = new BrainBus();
  const notesJob = vi.fn(async () => ['the notes job is taken (job 1)']);
  bus.join({ id: DATA_SEAT, source: 'data', calls: { [NOTES_JOB_CALL]: notesJob } });
  let results = opts.results ?? [];
  // The return path's results, handed to the next turn that takes them (the result turn takes them first).
  bus.takeResults = () => { const got = results; results = []; return { results: got, commit: () => undefined }; };
  const body = new CompanionBody({ send: () => undefined, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sit', does: 'sits' }], places: [], words: [], scene: [] } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus,
    gate: new TurnGate() });
  return { svc, spoken, notesJob, turnsTaken: () => i };
}

const DATA_RESULT: ResultLines[] = [{ from: 'data', tag: DATA_ANSWER_TAG, lines: ['the change to the Chess note waits for the streamer\'s spoken yes'] }];

// The two control shapes the Brain writes, as the Brain writes them (the ASKED rule's own order).
const ENDS_ASKED = reply('Nothing has changed yet. Are you sure you want me to go ahead?\nASKED');
const ENDS_SKILL = reply('I will hand that over now.\nSKILL notes_job replace the Chess note');
const ASKED_THEN_SKILL = reply('Shall I delete them?\nASKED\nSKILL notes_job delete the three notes');

/** Every turn kind that is not the streamer's voice: each driven once with `answer`, what it spoke or returned. */
const UNOPENED: Record<string, (answer: string) => Promise<{ said: string[]; result: unknown }>> = {
  greeting: async (answer) => { const w = world([{ answer }]); const result = await w.svc.warmUp({ greet: true }); return { said: w.spoken, result }; },
  reminder: async (answer) => { const w = world([{ answer }]); const result = await w.svc.reminder({ text: 'stretch your legs', at: '21:00' }); return { said: w.spoken, result }; },
  result: async (answer) => { const w = world([{ answer }], { results: DATA_RESULT }); const result = await w.svc.helperResult('data'); return { said: w.spoken, result }; },
  link: async (answer) => {
    const w = world([{ answer }]); const result = await w.svc.linkRefusalTurn({ sayAs: 'Sam', platform: 'twitch', at: Date.now() - 2000, fact: 'Sam sent a link.' });
    return { said: [...w.spoken, ...(result.ok ? [result.reply] : [])], result };
  },
};

describe('the one exit: what it takes off, and what it leaves', () => {
  it('takes off a standalone ASKED line, a trailing ASKED, and any SKILL line (folded or on its own line)', () => {
    expect(spokenExit('Are you sure?\nASKED')).toBe('Are you sure?');
    expect(spokenExit('Are you sure? ASKED')).toBe('Are you sure?');
    expect(spokenExit('Are you sure? **ASKED**')).toBe('Are you sure?');
    expect(spokenExit('Here you go.\nSKILL notes_job write a note')).toBe('Here you go.');
    expect(spokenExit('Here you go. SKILL notes_job write a note')).toBe('Here you go.');
    expect(spokenExit('Sure? ASKED SKILL notes_job delete the three notes')).toBe('Sure?');
    expect(spokenExit('Sure?\nSKILL notes_job replace it\nASKED')).toBe('Sure?');
    expect(spokenExit('ASKED')).toBe('');
    expect(spokenExit('SKILL sit')).toBe('');
  });

  it('(5) leaves the word in ordinary speech: "you asked me", "Asked and answered", a skill named in a sentence', () => {
    expect(spokenExit('You asked me about chess, and I said the Caro-Kann.')).toBe('You asked me about chess, and I said the Caro-Kann.');
    expect(spokenExit('Asked and answered!')).toBe('Asked and answered!');
    expect(spokenExit('That took real skill, well played.')).toBe('That took real skill, well played.');
    expect(spokenExit('I asked')).toBe('I asked');
  });
});

describe('(1, 2) no turn kind speaks a control line', () => {
  for (const [kind, run] of Object.entries(UNOPENED)) {
    for (const [shape, answer] of [['…?\\nASKED', ENDS_ASKED], ['a SKILL line', ENDS_SKILL], ['ASKED then SKILL', ASKED_THEN_SKILL]] as const) {
      it(`RED: the ${kind} turn, a reply ending on ${shape}: nothing spoken holds ASKED or SKILL`, async () => {
        const { said } = await run(answer);
        expect(said.join(' ')).not.toMatch(CONTROL);
      });
    }
  }
});

describe('(3) asked counts only on a turn the streamer opened by voice', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  for (const kind of Object.keys(UNOPENED)) {
    it(`SECURITY (W2): the ${kind} turn ending on ASKED returns no asked, and opens no window for the next spoken turn`, async () => {
      vi.useRealTimers();
      const { result } = await UNOPENED[kind]!(ENDS_ASKED);
      expect(JSON.stringify(result)).not.toMatch(/"asked"/);
    });
  }

  it('SECURITY (W2): a result turn ending on ASKED, then a plain spoken turn: the spoken turn is not asked', async () => {
    const w = world([{ answer: ENDS_ASKED }, { answer: reply('Sounds good.') }], { results: DATA_RESULT });
    vi.useRealTimers();
    await w.svc.helperResult('data');
    vi.useFakeTimers();
    const turn = w.svc.converse('what is up');
    await vi.advanceTimersByTimeAsync(10);
    const r = await turn;
    expect(r).toMatchObject({ ok: true, reply: 'Sounds good.' });
    expect(r.asked).toBeUndefined();
  });
});

describe('(4) case 6 stays green: the spoken turn', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const say = async (w: ReturnType<typeof world>, text: string) => { const turn = w.svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };

  it('a whole reply ending on ASKED: asked, the question spoken without the word', async () => {
    const w = world([{ answer: reply('Which colour do you like best?\nASKED') }]);
    expect(await say(w, 'ask me a colour')).toMatchObject({ ok: true, asked: true, reply: 'Which colour do you like best?' });
    expect(w.spoken).toEqual(['Which colour do you like best?']);
  });

  it('phrases handed (the Codex reader folds the line): asked, nothing spoken holds the word', async () => {
    const w = world([{ answer: reply('Which colour do you like best?\nASKED'), phrases: ['Which colour do you like best? ASKED'] }]);
    expect(await say(w, 'ask me a colour')).toMatchObject({ ok: true, asked: true });
    expect(w.spoken).toEqual(['Which colour do you like best?']);
  });

  it('a seat row after ASKED (the held-notes shape), whole and in phrases: the job goes once, nothing spoken holds a control word', async () => {
    const seated = reply('It waits for your yes. Are you sure?\nASKED');
    const whole = world([{ answer: ASKED_THEN_SKILL }, { answer: seated }]);
    expect(await say(whole, 'delete the three notes')).toMatchObject({ ok: true, asked: true });
    expect(whole.notesJob).toHaveBeenCalledTimes(1);
    expect(whole.spoken.join(' ')).not.toMatch(CONTROL);
    const streamed = world([{ answer: ASKED_THEN_SKILL, phrases: ['Shall I delete them?', 'ASKED SKILL notes_job delete the three notes'] }, { answer: seated }]);
    await say(streamed, 'delete the three notes');
    expect(streamed.notesJob).toHaveBeenCalledTimes(1);
    expect(streamed.spoken.join(' ')).not.toMatch(CONTROL);
  });

  it('ordinary "asked" in a spoken reply is spoken as written, and the turn is not asked', async () => {
    const w = world([{ answer: reply('You asked me about chess earlier, and I still like the Caro-Kann.') }]);
    const r = await say(w, 'what did I ask');
    expect(w.spoken).toEqual(['You asked me about chess earlier, and I still like the Caro-Kann.']);
    expect(r.asked).toBeUndefined();
  });
});

describe('(2) STRUCTURE: one exit, so a new speak site cannot skip it silently', () => {
  const src = readFileSync(fileURLToPath(new URL('./conversation.ts', import.meta.url)), 'utf8')
    .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n'); // code only, not the comments that name them
  it('`this.deps.speak(` is called once, inside `voice`, which runs the exit', () => {
    expect(src.match(/this\.deps\.speak\(/g) ?? []).toHaveLength(1);
    expect(src).toMatch(/private voice\([^)]*\)[^{]*\{[^}]*spokenExit\([^}]*this\.deps\.speak\(/);
  });
  it('`sanitizeSpoken(` is called once, inside the exit; every `fitSpoken(` is handed the exit\'s text', () => {
    expect(src.match(/sanitizeSpoken\(/g) ?? []).toHaveLength(1);
    expect(src).toMatch(/export function spokenExit\([^)]*\)[^{]*\{[\s\S]*?sanitizeSpoken\(/);
    const fits = src.match(/fitSpoken\([^,]*/g) ?? [];
    expect(fits.length).toBeGreaterThan(0);
    for (const f of fits) expect(f, f).toMatch(/^fitSpoken\(spokenExit\(/);
  });
});
