/**
 * A HELD ADD IS ASKED ALOUD, NEVER SAID AS KEPT (ruling, phase B1).
 *
 * The Dev Suite's `add-ask-back-answer-once`, live on `950d85c5`: asked "Did you mean Friday at nine PM or ten AM?",
 * the streamer answered "Nine PM." The Brain wrote "Nine PM, got it." and `SKILL add_to_note [war-dogs] Play it on
 * Friday at 9 PM.`; the notebook held the add (no keep cue in "Nine PM.", `memory/notebook/voice.ts`), the seat's answer told
 * the Brain "you have asked, so say nothing more about it" in a second prompt, and nobody asked the yes. The note was
 * not kept and the streamer heard "got it".
 *
 * Now the seat answers a held add with the daemon's own question (`heldSaid`, made from the door's result, never the
 * model's words), the turn says it as its reply or follow-up, and no second prompt is sent. The yes still keeps it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationService } from '../../avatar/conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from '../../avatar/cliPool.js';
import { CompanionBody } from '../../avatar/body.js';
import { BrainBus, TurnGate } from '../../brain/bus.js';
import * as seatModule from '../../brain/notebookSeat.js';
import { createNotebook, type Notebook } from './index.js';

const NOW = new Date('2026-12-07T20:15:00');
const NOTE = 'war-dogs';
const LINE = 'Play it on Friday at 9 PM.';
const ROW = `SKILL add_to_note [${NOTE}] ${LINE}`;
const ANSWER = 'Nine PM.';
/** The daemon's own question for the held line: the note as it is said, the line, a question mark. */
const ASKED = 'Shall I add to your war dogs note: Play it on Friday at 9 PM?';
const KEPT_WORDS = /\b(got it|added|saved|kept|noted)\b/i;

const flog = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

const file = () => readFile(join(base, 'notebook', `${NOTE}.md`), 'utf8');

/** The real notebook on the real bus and the real conversation service; a scripted pool for the model. A reply given
 *  as an array is streamed: each part goes to `onPhrase` before the turn resolves. */
async function talk(replies: Array<string | string[]>) {
  const sent: string[] = [], spoken: string[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt | string, opts?: { onInputConfirmed?: () => void; onPhrase?: (p: string) => void }) => {
      sent.push(typeof prompt === 'string' ? prompt : prompt.full);
      opts?.onInputConfirmed?.();
      const reply = replies[sent.length - 1];
      if (reply === undefined) return Promise.resolve<TurnResult>({ ok: false, error: 'no more turns', ms: 0 });
      if (Array.isArray(reply)) for (const part of reply.slice(0, -1)) opts?.onPhrase?.(part);
      // As the decoder gives it: the folded reply, and the line-kept one in `lines` (the ASKED line is read from there).
      const whole = Array.isArray(reply) ? reply.join('\n') : reply;
      return Promise.resolve<TurnResult>({ ok: true, reply: whole.replace(/\s*\n\s*/g, ' '), lines: whole, ms: 5 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  nb = createNotebook({ dataDir: () => base, log: flog, knownNames: () => [] });
  await nb.open();
  await nb.owner.write(NOTE, '# War Dogs\n\nA game idea for the stream.\n');
  const seat = seatModule.notebookSeat(nb, { now: () => new Date() });
  const bus = new BrainBus();
  const body = new CompanionBody({ send: () => undefined, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sit', does: 'sits' }], places: [], words: [], scene: [] } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus, gate: new TurnGate(), notebook: seat.dep });
  const joined = bus.join(seat.spec);
  if (!joined.ok) throw new Error(joined.why);
  return { svc, sent, spoken };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-held-add-'));
});
afterEach(async () => {
  await nb?.dispose();
  vi.useRealTimers();
  vi.clearAllMocks();
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('a held add is asked aloud by the daemon, never said as kept', () => {
  it('RED (the live "Nine PM, got it."): a whole reply; the question replaces it, with no second prompt', async () => {
    const t = await talk([`Nine PM, got it. ${ROW}`, 'Got it, saved.']);
    const r = await t.svc.converse(ANSWER);
    await nb.idle();
    expect(await file()).not.toContain('Friday at 9 PM');
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual([ASKED]);
    expect(t.spoken.join(' ')).not.toMatch(KEPT_WORDS);
    expect(r).toMatchObject({ ok: true, reply: ASKED, asked: true });
  });

  it('a streamed reply: its spoken phrase stands, and the follow-up is the daemon\'s question, not a second prompt', async () => {
    const t = await talk([[ANSWER, ROW]]);
    const r = await t.svc.converse(ANSWER);
    await nb.idle();
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual([ANSWER, ASKED]);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('the yes after the question keeps the line in the note', async () => {
    const t = await talk([`Nine PM, got it. ${ROW}`, 'Done.']);
    await t.svc.converse(ANSWER);
    await t.svc.converse('yes');
    await nb.idle();
    expect(t.sent[1]).toContain(`notebook: kept: ${NOTE}`);
    expect(await file()).toContain('Play it on Friday at 9 PM');
  });

  it('the Brain asked itself (its ASKED line): its own question stands, as before', async () => {
    const t = await talk([`Add Friday at nine PM to your War Dogs note?\nASKED\n${ROW}`]);
    const r = await t.svc.converse(ANSWER);
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual(['Add Friday at nine PM to your War Dogs note?']);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('an add his own sentence asked for is still kept at once and said as added', async () => {
    const t = await talk([`Sure. ${ROW}`]);
    await t.svc.converse('add to my war dogs note: play it on Friday at 9 PM');
    await nb.idle();
    expect(await file()).toContain('Play it on Friday at 9 PM');
    expect(t.spoken).toEqual(['Added to your war dogs note: Play it on Friday at 9 PM.']);
  });
});

describe('the seat\'s held line', () => {
  it('heldSaid reads the held question off the seat\'s answer; addedSaid never takes it as kept', () => {
    const heldSaid = (seatModule as Record<string, unknown>).heldSaid as ((l: readonly string[]) => string | null) | undefined;
    expect(typeof heldSaid).toBe('function');
    const lines = [`asked: the streamer's next spoken yes keeps "${LINE}" in ${NOTE}; you have asked, so say nothing more about it`, `held: ${ASKED}`];
    expect(heldSaid!(lines)).toBe(ASKED);
    expect(heldSaid!(['added: Added to your war dogs note: x.'])).toBeNull();
    expect(seatModule.addedSaid(lines)).toBeNull();
  });

  it('heldSentence names the note and the line, and a time note its time', () => {
    const heldSentence = (seatModule as Record<string, unknown>).heldSentence as ((p: string, t: string, now: Date, at?: string) => string) | undefined;
    expect(typeof heldSentence).toBe('function');
    expect(heldSentence!(NOTE, LINE, NOW)).toBe(ASKED);
    expect(heldSentence!(NOTE, 'play it on Friday', NOW, '21:00')).toMatch(/^Shall I add to your war dogs note at .+: play it on Friday\?$/);
  });
});
