/**
 * A HELD "REMEMBER" IS ASKED ALOUD, NEVER LEFT SILENT (the sibling of `heldAddAsks.test.ts`).
 *
 * A `remember` the notebook holds for the yes ("Ask before keeping" on, a place, a time or a person) used to answer the
 * Brain in a second prompt: "asked: … you have asked, so say nothing more about it", which is false for a hold the daemon
 * made itself. The streamer heard "got it" or nothing, and his next sentence dropped the note. Now the seat answers with
 * the daemon's own question (`held:`, from the door's result), said as the turn's reply, with no second prompt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationService } from '../../avatar/conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from '../../avatar/cliPool.js';
import { CompanionBody } from '../../avatar/body.js';
import { BrainBus, TurnGate } from '../../brain/bus.js';
import * as seatModule from '../../brain/notebookSeat.js';
import { createNotebook, type Notebook } from './index.js';

const NOW = new Date('2026-12-07T20:15:00');
const SAID = 'remember that we play war dogs on Friday at 9 PM, put it in games';
const ROW = 'SKILL remember [games/war dogs] Play it on Friday at 9 PM.';
/** The daemon's own question: the place as it is said, the words, a question mark. */
const ASKED = 'Shall I keep a note in games, war dogs: Play it on Friday at 9 PM?';
const KEPT_WORDS = /\b(got it|added|saved|kept|noted)\b/i;

const flog = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

/** Every note under the notebook that holds `text`. */
async function withText(text: string, dir = join(base, 'notebook')): Promise<string[]> {
  await nb.idle();
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await withText(text, p));
    else if (e.name.endsWith('.md') && (await readFile(p, 'utf8')).includes(text)) out.push(p);
  }
  return out;
}

/** The real notebook on the real bus and the real conversation service; a scripted pool for the model. A reply given
 *  as an array is streamed: each part but the last goes to `onPhrase` before the turn resolves. */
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
  base = await mkdtemp(join(tmpdir(), 'nakama-held-remember-'));
});
afterEach(async () => {
  await nb?.dispose();
  vi.useRealTimers();
  vi.clearAllMocks();
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('a held remember is asked aloud by the daemon, never said as kept', () => {
  it('RED: a whole reply that says it was kept; the question replaces it, with no second prompt', async () => {
    const t = await talk([`Got it, noted. ${ROW}`, 'Saved it in games.']);
    const r = await t.svc.converse(SAID);
    expect(await withText('Play it on Friday')).toEqual([]);
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual([ASKED]);
    expect(t.spoken.join(' ')).not.toMatch(KEPT_WORDS);
    expect(r).toMatchObject({ ok: true, reply: ASKED, asked: true });
  });

  it('a streamed reply: its spoken phrase stands, and the follow-up is the daemon\'s question, not a second prompt', async () => {
    const t = await talk([['Sure.', ROW]]);
    const r = await t.svc.converse(SAID);
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual(['Sure.', ASKED]);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('a timed note: the question names its time', async () => {
    const t = await talk(['On it. SKILL remember at 21:00 stream the war dogs idea']);
    const r = await t.svc.converse('remember to remind me at nine PM to stream the war dogs idea');
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual(['Shall I remind you at 21:00 on 2026-12-07: stream the war dogs idea?']);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('the yes after the question keeps the note where it was asked', async () => {
    const t = await talk([`Got it. ${ROW}`, 'It is in games, war dogs.']);
    await t.svc.converse(SAID);
    await t.svc.converse('yes');
    expect(t.sent[1]).toContain('notebook: kept: games/war dogs');
    expect(await withText('Play it on Friday at 9 PM')).toHaveLength(1);
  });

  it('the Brain asked itself (its ASKED line): its own question stands, as before', async () => {
    const t = await talk([`Keep that in games?\nASKED\n${ROW}`]);
    const r = await t.svc.converse(SAID);
    expect(t.sent).toHaveLength(1);
    expect(t.spoken).toEqual(['Keep that in games?']);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('with "Ask before keeping" off, his own words are kept at once and said as kept, as before', async () => {
    const t = await talk(['Sure. SKILL remember chat loves the dragon dance', 'Kept it in your notes.']);
    await nb.owner.setAskBeforeKeeping(false);
    const r = await t.svc.converse('remember that chat loves the dragon dance');
    expect(await withText('chat loves the dragon dance')).toHaveLength(1);
    expect(t.sent).toHaveLength(2);
    expect(t.sent[1]).toContain('kept: notes/');
    expect(t.spoken).toEqual(['Kept it in your notes.']);
    expect(r).not.toHaveProperty('asked');
  });
});

describe('the seat\'s held note line', () => {
  it('heldNoteSentence names the place (a stamped note has none) and a timed note its time', () => {
    const say = (seatModule as Record<string, unknown>).heldNoteSentence as ((p: string, t: string, at?: string) => string) | undefined;
    expect(typeof say).toBe('function');
    expect(say!('games/war dogs', 'Play it on Friday at 9 PM.')).toBe(ASKED);
    expect(say!('notes/2026-12-07 2015', 'chat loves the dragon dance')).toBe('Shall I keep a note: chat loves the dragon dance?');
    expect(say!('notes/stream-plans/war_dogs', 'x')).toBe('Shall I keep a note in stream plans, war dogs: x?');
    expect(say!('reminders/2026-12-07 2015', 'stream it', '2026-12-07T21:00:00-08:00')).toBe('Shall I remind you at 21:00 on 2026-12-07: stream it?');
    expect(seatModule.heldSaid([`asked: x`, `held: ${ASKED}`])).toBe(ASKED);
  });
});
