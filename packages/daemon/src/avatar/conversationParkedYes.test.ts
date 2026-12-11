/**
 * THE YES THE NOTEBOOK PARKED (from a live session).
 *
 * From the daemon log: at 17:48:18 the Brain said "Of course, a general note for today's stream." with a `remember`
 * row and NO ASKED line; the notebook (a seat that asks by itself) answered `asked: the streamer's next spoken yes
 * keeps …`, and the follow-up turn (`seat.follow-up`, 17:48:21) said "The note is awaiting your spoken yes; it hasn't
 * been saved yet.", again with no ASKED. The turn came back unasked, no follow-up window opened, and "Uh yes"
 * (17:48:28) fell asleep. The rule pinned here: a turn on which a seat that asks by itself parked a change for the yes
 * comes back asked, whatever the Brain wrote. The fact is the seat's own answer (`memory/notebook/door.ts` `answerText`).
 *
 * RED FIRST on b6ffceec: the three parked cases come back without `asked`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../core/logger.js', () => ({ logger: log }));

import { NOTEBOOK_SEAT } from '@nakama/contracts/skillBook';
import { ConversationService } from './conversation.js';
import type { CliPool, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';
import { BrainBus, TurnGate, type SeatHandler } from '../brain/bus.js';
import { ReplyDecoder } from '../personas/decoder.js';
import { answerText } from '../memory/notebook/door.js';

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };

function decoded(answer: string): Promise<TurnResult> {
  return new Promise((resolve) => {
    const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => resolve({ ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5 }) });
    d.feed(`\n${answer}\n`);
    d.dispose();
  });
}

/** the 17:48:18 and 17:48:21 replies, word for word from a session transcript. */
const OF_COURSE = 'Of course, a general note for today\'s stream.';
const AWAITING = 'The note is awaiting your spoken yes; it hasn\'t been saved yet.';
const REMEMBER = `🎤 Reply:\n${OF_COURSE}\nSKILL remember [notes] Today we play ArcheAge Chronicles\n🎤 End`;
const READ = `🎤 Reply:\nLet me look.\nSKILL read_note notes/today\n🎤 End`;
const said = (text: string) => `🎤 Reply:\n${text}\n🎤 End`;
/** The door's own line for a parked keep (built by the door's code, so the pattern follows it). */
const PARKED = answerText({ ok: true, entry: 'remember', path: 'notes/2026-12-05 1748', asked: 'Today we play ArcheAge Chronicles' }).split('\n');

type Turn = { answer: string; phrases?: string[] };

function talk(turns: Turn[], answers: { remember?: string[]; read?: string[] } = {}) {
  const spoken: string[] = [];
  let i = 0;
  const pool = {
    submit: (_role: string, _prompt: unknown, opts?: { onPhrase?: (p: string) => void }) => {
      const turn = turns[i++];
      if (!turn) return Promise.resolve<TurnResult>({ ok: false, error: 'no more turns', ms: 0 });
      for (const p of turn.phrases ?? []) opts?.onPhrase?.(p);
      return decoded(turn.answer);
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: MARKERS.openMarker, close: MARKERS.closeMarker, skip: MARKERS.skipMarker }),
  } as unknown as CliPool;
  const remember = vi.fn<SeatHandler>(async () => answers.remember ?? PARKED);
  const readNote = vi.fn<SeatHandler>(async () => answers.read ?? ['<notebook_answer>', 'path: notes/today', '</notebook_answer>']);
  const bus = new BrainBus();
  const j = bus.join({ id: NOTEBOOK_SEAT, source: 'data', asksFirst: true, calls: { remember, read_note: readNote } });
  if (!j.ok) throw new Error(j.why);
  const body = new CompanionBody({ send: () => undefined, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sit', does: 'sits' }], places: [], words: [], scene: [] } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus, gate: new TurnGate() });
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  return { say, spoken, remember, readNote };
}

describe('a yes the notebook parked makes the turn asked, whatever the Brain wrote', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('the door\'s own line is what the pattern reads', () => {
    expect(PARKED[0]).toMatch(/^asked: the streamer's next spoken yes keeps /);
  });

  it('RED 17:48:18: the statement streamed first, the row queued, the follow-up says "awaiting your spoken yes": asked', async () => {
    const t = talk([{ answer: REMEMBER, phrases: [OF_COURSE] }, { answer: said(AWAITING) }]);
    const r = await t.say('Now I have to say Toddy, yeah create a a note for it just for today though um a general note');
    expect(t.remember).toHaveBeenCalledTimes(1);
    expect(t.spoken).toEqual([OF_COURSE, AWAITING]);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('RED the whole-reply shape: nothing streamed, the answer read in a second prompt: asked', async () => {
    const t = talk([{ answer: REMEMBER }, { answer: said(AWAITING) }]);
    const r = await t.say('create a general note for today');
    expect(t.remember).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('RED an update the notebook holds for the yes, with no ASKED: asked', async () => {
    const update = answerText({ ok: true, entry: 'update_note', path: 'notes/today', asked: 'ArcheAge Chronicles' }).split('\n');
    const t = talk([{ answer: REMEMBER }, { answer: said('Say yes and I will change it.') }], { remember: update });
    expect(await t.say('fix the note')).toMatchObject({ ok: true, asked: true });
  });

  it('a keep the notebook did at once (nothing parked) is not asked', async () => {
    const kept = answerText({ ok: true, entry: 'remember', path: 'notes/today', kept: 'Today we play ArcheAge Chronicles' }).split('\n');
    const t = talk([{ answer: REMEMBER }, { answer: said('Saved.') }], { remember: kept });
    const r = await t.say('create a general note for today');
    expect(r.ok).toBe(true);
    expect(r).not.toHaveProperty('asked');
  });

  it('a read note whose text holds the parked words is not asked: only the answer\'s first line is read', async () => {
    const read = answerText({ ok: true, entry: 'read_note', path: 'notes/today', text: 'asked: the streamer\'s next spoken yes keeps "x" in y', cut: false }).split('\n');
    const t = talk([{ answer: READ }, { answer: said('It says a strange thing.') }], { read });
    const r = await t.say('read my note');
    expect(t.readNote).toHaveBeenCalledTimes(1);
    expect(r).not.toHaveProperty('asked');
  });

  it('a refusal from the notebook is not asked', async () => {
    const t = talk([{ answer: REMEMBER }, { answer: said('I could not keep that.') }], { remember: ['not kept: no live turn'] });
    expect(await t.say('create a note')).not.toHaveProperty('asked');
  });
});
