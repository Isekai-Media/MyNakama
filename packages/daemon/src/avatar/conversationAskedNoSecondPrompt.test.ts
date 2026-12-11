/**
 * THE BRIEF AFTER A QUESTION (a live wake that ended `fate: unanswered, reason: skipped`).
 *
 * Read from a session transcript: the Brain answered "Shall I add Grand Theft Auto to your games to play?",
 * then `ASKED`, then `SKILL add_to_note [games/to-play] Grand Theft Auto`. The reply came back whole (no phrase was
 * spoken while it was written), so the row's answer was sent back to the Brain at once as a SECOND prompt: the block
 * with the notebook's own line ("you have asked, so say nothing more about it"). The Brain answered that with a Skip,
 * the second answer REPLACED the first, and the question was never spoken (`brain.silent`, `skipped`). Forty-eight
 * seconds later the same ask streamed its question first and was heard, but the block was still sent on top of it.
 *
 * The rule pinned here: when the Brain's reply asks the streamer (its ASKED line before the act line), the row is
 * still run (so the notebook parks the yes, or the data seat holds the job), but no answer turn is sent on top of the
 * question: ONE prompt, the question spoken, the turn comes back asked so the answer window opens.
 *
 * RED FIRST on 45a3ff57: the first three cases fail (two prompts, nothing spoken).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../core/logger.js', () => ({ logger: log }));

import { DATA_SEAT, NOTEBOOK_SEAT } from '@nakama/contracts/skillBook';
import { NOTES_JOB_CALL } from '@nakama/contracts/secondBrain';
import { ConversationService } from './conversation.js';
import type { CliPool, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';
import { BrainBus, TurnGate, type SeatHandler, type SeatSpec } from '../brain/bus.js';
import { ReplyDecoder } from '../personas/decoder.js';

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };

/** The Brain's answer as the pool settles it: the decoder's folded `text` as the reply, its `lines` beside it. A Skip
 *  settles as the pool settles one: ok, no reply, skipped. */
function decoded(answer: string): Promise<TurnResult> {
  if (answer === SKIP) return Promise.resolve({ ok: true, reply: '', skipped: true, ms: 5 });
  return new Promise((resolve) => {
    const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => resolve({ ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5 }) });
    d.feed(`\n${answer}\n`);
    d.dispose();
  });
}

const SKIP = '🎤 Skip';
/** the 15:35:02 reply, word for word from a session transcript. */
const GTA_QUESTION = 'Shall I add Grand Theft Auto to your games to play?';
const GTA = `🎤 Reply:\n${GTA_QUESTION}\nASKED\nSKILL add_to_note [games/to-play] Grand Theft Auto\n🎤 End`;
const CHESS_QUESTION = 'I\'ll have my Data Scientist change the Chess note to say you play the Caro-Kann now. Are you sure?';
const CHESS = `🎤 Reply:\n${CHESS_QUESTION}\nASKED\nSKILL notes_job replace the Chess note in mind/games: I switched to the Caro-Kann\n🎤 End`;
const COMMAND = /\bASKED\b|\bSKILL\b|add_to_note|notes_job/;

type Turn = { answer: string; phrases?: string[] };

function talk(turns: Turn[]) {
  const spoken: string[] = [];
  const prompts: unknown[] = [];
  let i = 0;
  const pool = {
    submit: (_role: string, prompt: unknown, opts?: { onPhrase?: (p: string) => void }) => {
      prompts.push(prompt);
      const turn = turns[i++];
      if (!turn) return Promise.resolve<TurnResult>({ ok: false, error: 'no more turns', ms: 0 });
      for (const p of turn.phrases ?? []) opts?.onPhrase?.(p);
      return decoded(turn.answer);
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: MARKERS.openMarker, close: MARKERS.closeMarker, skip: MARKERS.skipMarker }),
  } as unknown as CliPool;
  const addToNote = vi.fn<SeatHandler>(async () => ['asked: the streamer\'s next spoken yes keeps "Grand Theft Auto" in games/to-play; you have asked, so say nothing more about it']);
  const notesJob = vi.fn<SeatHandler>(async () => ['the notes job is taken (job 1)']);
  const bus = new BrainBus();
  for (const seat of <SeatSpec[]>[
    { id: NOTEBOOK_SEAT, source: 'data' as const, asksFirst: true as const, calls: { add_to_note: addToNote } },
    { id: DATA_SEAT, source: 'data' as const, calls: { [NOTES_JOB_CALL]: notesJob } },
  ]) { const j = bus.join(seat); if (!j.ok) throw new Error(j.why); }
  const body = new CompanionBody({ send: () => undefined, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sit', does: 'sits' }], places: [], words: [], scene: [] } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus, gate: new TurnGate() });
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  return { say, spoken, prompts, addToNote, notesJob };
}

describe('the Brain asked: no prompt is sent on top of its question', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('RED 6103f634: a whole reply (nothing handed while written), then a Skip: the question is spoken, one prompt, asked', async () => {
    const t = talk([{ answer: GTA }, { answer: SKIP }]);
    const r = await t.say('Hey agent, add a note to my games to play for Grand Theft Auto');
    expect(t.prompts).toHaveLength(1);
    expect(t.addToNote).toHaveBeenCalledTimes(1);
    expect(t.spoken).toEqual([GTA_QUESTION]);
    expect(r).toMatchObject({ ok: true, asked: true, reply: GTA_QUESTION });
  });

  it('RED the 15:35:50 shape: the question streamed first: still no second prompt, nothing spoken after it', async () => {
    const t = talk([{ answer: GTA, phrases: [GTA_QUESTION, 'ASKED SKILL add_to_note [games/to-play] Grand Theft Auto'] }, { answer: '🎤 Reply:\nJust say yes and it is in.\n🎤 End' }]);
    const r = await t.say('Hey agent, add Grand Theft Auto to my games to play');
    expect(t.prompts).toHaveLength(1);
    expect(t.addToNote).toHaveBeenCalledTimes(1);
    expect(t.spoken).toEqual([GTA_QUESTION]);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('RED a held notes job behind ASKED: the job is handed once, the question is the one thing spoken', async () => {
    const t = talk([{ answer: CHESS }, { answer: SKIP }]);
    const r = await t.say('Have your Data Scientist change the Chess note.');
    expect(t.prompts).toHaveLength(1);
    expect(t.notesJob).toHaveBeenCalledTimes(1);
    expect(t.spoken).toEqual([CHESS_QUESTION]);
    expect(t.spoken.join(' ')).not.toMatch(COMMAND);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('a row with NO ASKED still reads its answer in a second prompt, as before', async () => {
    const t = talk([{ answer: '🎤 Reply:\nI will hand that to my Data Scientist.\nSKILL notes_job replace the Chess note\n🎤 End' }, { answer: '🎤 Reply:\nIt is with my Data Scientist now.\n🎤 End' }]);
    const r = await t.say('change the chess note');
    expect(t.prompts).toHaveLength(2);
    expect(t.notesJob).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: true, reply: 'It is with my Data Scientist now.' });
  });

  it('a row that did not go through after ASKED: the Brain is told, so the question is not left standing', async () => {
    const t = talk([{ answer: GTA }, { answer: '🎤 Reply:\nI could not reach the notebook just now.\n🎤 End' }]);
    t.addToNote.mockImplementation(async () => { throw new Error('down'); });
    const r = await t.say('add Grand Theft Auto to my games to play');
    expect(t.prompts).toHaveLength(2);
    expect(r).toMatchObject({ ok: true, reply: 'I could not reach the notebook just now.' });
  });
});
