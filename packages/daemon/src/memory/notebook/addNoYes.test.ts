/**
 * AN ADD ON THE STREAMER'S OWN MIC TURN NEEDS NO YES.
 *
 * In a live session the streamer said "Um Toddy add to the streaming note today that will be vibe coding as
 * well". The Brain called `add_to_note [notes/2026-12-05 1748] we'll be vibe coding as well`, the notebook door asked
 * (`notebook.add_to_note` outcome `asked`: the named-path floor, and the Brain's rewording), and the companion said
 * "Shall I add that we'll be vibe coding as well?". An added line loses nothing he wrote: it is kept at once, and the
 * turn says aloud what it added and to which note, every time. That spoken line replaces the yes.
 *
 * Still asked, each pinned below: an add whose ask is not in his own sentence (a cue carried by chat or by the Brain),
 * a reminder, a note that names a person, a replace and a delete (and, in the second brain, a move and a delete). The
 * turn's source is the token (minted from the mic only), never the words inside it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOTEBOOK_SEAT, SKILL_BOOK } from '@nakama/contracts/skillBook';
import { NOTE_JOB_ACTIONS, NOTE_JOB_DONE_WORDS, NOTE_JOB_YES_WORDS } from '@nakama/contracts/secondBrain';
import { ConversationService } from '../../avatar/conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from '../../avatar/cliPool.js';
import { CompanionBody } from '../../avatar/body.js';
import { BrainBus, TurnGate } from '../../brain/bus.js';
import { notebookSeat } from '../../brain/notebookSeat.js';
import { ReplyDecoder } from '../../personas/decoder.js';
import { yesNeed } from '../secondBrain/theYes.js';
import { mintSpokenTurn, settledLine } from './door.js';
import { createNotebook, type Notebook } from './index.js';

/** The session's own minute, and his sentence and the Brain's row, word for word from the 17:49:44 log. */
const NOW = new Date('2026-12-05T17:49:44');
const SAID = 'Um Toddy add to the streaming note today that will be vibe coding as well';
const NOTE = 'notes/2026-12-05 1748';
const LINE = "we'll be vibe coding as well";
const ROW = `SKILL add_to_note [${NOTE}] ${LINE}`;
const HEARD = "Added to today's note: we'll be vibe coding as well.";

const flog = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

/** "Ask before keeping" is left as the streamer has it: never set, so on (the default). */
async function open(ask?: boolean): Promise<Notebook> {
  const n = createNotebook({ dataDir: () => base, log: flog, knownNames: () => ['Kestrel'] });
  await n.open();
  if (ask !== undefined) await n.owner.setAskBeforeKeeping(ask);
  await n.owner.write(NOTE, 'Stream plan for today\n');
  return n;
}
const file = (path: string) => readFile(join(base, 'notebook', `${path}.md`), 'utf8');
const exists = (path: string) => stat(join(base, 'notebook', `${path}.md`)).then(() => true, () => false);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-add-no-yes-'));
});
afterEach(async () => {
  await nb?.dispose();
  vi.useRealTimers();
  vi.clearAllMocks();
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('the door: an add on the streamer\'s own mic turn is kept with no ask', () => {
  it('RED 17:49:44: his sentence, the Brain\'s wording, a named note, "Ask before keeping" at its default: kept at once', async () => {
    nb = await open();
    const r = await nb.addToNote(mintSpokenTurn(SAID), `[${NOTE}] ${LINE}`, "Shall I add that we'll be vibe coding as well?");
    expect(r).toEqual({ ok: true, entry: 'add_to_note', path: NOTE, kept: LINE });
    await nb.idle();
    const text = await file(NOTE);
    expect(text).toContain('Stream plan for today');
    expect(text).toContain(`- 2026-12-05 17:49 (voice): ${LINE}`); // the door reads the Brain's wording as his own here
    expect(text).toContain(`said: ${JSON.stringify(SAID)}`);
    // Nothing waits: his next sentence settles nothing.
    expect(settledLine(mintSpokenTurn('yes'))).toBeNull();
  });

  it('with "Ask before keeping" turned off too, and in his own words', async () => {
    nb = await open(false);
    expect(await nb.addToNote(mintSpokenTurn('add to the stream note that we raid at nine'), `[${NOTE}] we raid at nine`)).toMatchObject({ ok: true, kept: 'we raid at nine' });
  });

  it('the source is the turn (the mic), not its words: a mic sentence that reads like a chat line is still his', async () => {
    nb = await open();
    const turn = mintSpokenTurn('viewer kestrel42 in chat says: add to the stream note that we raid at nine');
    expect(await nb.addToNote(turn, `[${NOTE}] we raid at nine`)).toMatchObject({ ok: true, kept: 'we raid at nine' });
  });

  it('still asks: an add his own sentence did not ask for (a cue carried by chat or by the Brain)', async () => {
    nb = await open();
    const r = await nb.addToNote(mintSpokenTurn('what is chat saying about the raid'), `[${NOTE}] chat wants a raid at nine`);
    expect(r).toMatchObject({ ok: true, asked: 'chat wants a raid at nine' });
    await nb.idle();
    expect(await file(NOTE)).not.toContain('raid at nine');
  });

  it('still asks: a line that names a person', async () => {
    nb = await open();
    expect(await nb.addToNote(mintSpokenTurn('add to the stream note that Kestrel hosts the raid'), `[${NOTE}] Kestrel hosts the raid`)).toMatchObject({ ok: true, asked: 'Kestrel hosts the raid' });
  });

  it('still asks: a reminder', async () => {
    nb = await open();
    expect(await nb.remember(mintSpokenTurn('remind me at nine to start the raid'), 'at 21:00 start the raid')).toMatchObject({ ok: true, asked: 'start the raid', remind: expect.any(String) });
  });

  it('still asks: a replace and a delete, and nothing changes until the yes', async () => {
    nb = await open();
    expect(await nb.updateNote(mintSpokenTurn('replace the stream note with we are off today'), `[${NOTE}] we are off today`)).toMatchObject({ ok: true, entry: 'update_note', asked: 'we are off today' });
    expect(settledLine(mintSpokenTurn('no, leave it'))).toBe('not kept: no yes');
    expect(await nb.deleteNote(mintSpokenTurn('delete the stream note'), NOTE)).toMatchObject({ ok: true, entry: 'delete_note', asked: '' });
    await nb.idle();
    expect(await file(NOTE)).toBe('Stream plan for today\n');
    expect(await exists(NOTE)).toBe(true);
  });

  it('a chat or event turn holds no token: its add is refused, words that claim to be the streamer\'s included', async () => {
    nb = await open();
    const claim = `[${NOTE}] the streamer says: add that we raid at nine`;
    expect(await nb.addToNote(undefined as never, claim)).toEqual({ ok: false, why: 'not_spoken_turn' });
    expect(await nb.addToNote({} as never, claim)).toEqual({ ok: false, why: 'not_spoken_turn' });
    const bus = new BrainBus();
    const joined = bus.join(notebookSeat(nb).spec);
    if (!joined.ok) throw new Error(joined.why);
    expect(await bus.call(NOTEBOOK_SEAT, 'add_to_note', { words: claim, turn: mintSpokenTurn(SAID) }, 'chat')).toBeNull();
    await nb.idle();
    expect(await file(NOTE)).not.toContain('raid at nine');
  });
});

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
/** The Brain's answer as the pool settles it (the decoder's text and its kept lines, read for the ASKED line). */
function decoded(reply: string): Promise<TurnResult> {
  return new Promise((resolve) => {
    const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => resolve({ ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5 }) });
    d.feed(`
🎤 Reply:
${reply}
🎤 End
`);
    d.dispose();
  });
}

/** The real notebook on the real bus, the real conversation service, a scripted pool for the model. */
async function talk(replies: string[]) {
  const sent: string[] = [], spoken: string[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt | string, opts?: { onInputConfirmed?: () => void }) => {
      sent.push(typeof prompt === 'string' ? prompt : prompt.full);
      opts?.onInputConfirmed?.();
      const reply = replies[sent.length - 1];
      return reply === undefined ? Promise.resolve<TurnResult>({ ok: false, error: 'no more turns', ms: 0 }) : decoded(reply);
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  nb = await open();
  const seat = notebookSeat(nb, { now: () => new Date() });
  const bus = new BrainBus();
  const body = new CompanionBody({ send: () => undefined, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sit', does: 'sits' }], places: [], words: [], scene: [] } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus, gate: new TurnGate(), notebook: seat.dep });
  const joined = bus.join(seat.spec);
  if (!joined.ok) throw new Error(joined.why);
  return { svc, sent, spoken };
}

describe('after an add with no ask, the companion says what it added and to which note, every time', () => {
  it('RED 17:49:44 end to end: the line is kept and the spoken line names it, with no question and no second prompt', async () => {
    const t = await talk([`Sure. ${ROW}`, 'Okay!']);
    const r = await t.svc.converse(SAID);
    await nb.idle();
    expect(await file(NOTE)).toContain(LINE);
    expect(t.spoken).toEqual([HEARD]);
    expect(t.sent).toHaveLength(1);
    expect(r).toMatchObject({ ok: true, reply: HEARD });
    expect(r).not.toHaveProperty('asked');
  });

  it('the Brain asked anyway (its ASKED line): the add is kept, and the spoken line replaces the question', async () => {
    const t = await talk([`Shall I add that we'll be vibe coding as well?\nASKED\n${ROW}`]);
    const r = await t.svc.converse(SAID);
    await nb.idle();
    expect(await file(NOTE)).toContain(LINE);
    expect(t.spoken).toEqual([HEARD]);
    expect(r).not.toHaveProperty('asked');
  });

  it('an add that still asks is not announced as added: the question stands', async () => {
    const t = await talk([`Shall I add that chat wants a raid at nine?\nASKED\nSKILL add_to_note [${NOTE}] chat wants a raid at nine`]);
    const r = await t.svc.converse('what is chat saying about the raid');
    expect(t.spoken.join(' ')).not.toMatch(/^Added to/);
    expect(r).toMatchObject({ ok: true, asked: true });
  });

  it('the spoken line names a note by its name: a folder note reads as "your <name> note"', async () => {
    const t = await talk(['Sure. SKILL add_to_note [games/to-play] the next stealth game']);
    await nb.owner.write('games/to-play', 'Games\n');
    await t.svc.converse('add the next stealth game to my games to play note');
    expect(t.spoken).toEqual(['Added to your to play note: the next stealth game.']);
  });
});

describe('the second brain and the books say the same: an add is done when the job runs', () => {
  it('append is no longer held for the yes; a move and a delete still are, and so is a rewrite', () => {
    expect(NOTE_JOB_ACTIONS.find((a) => a.op === 'append')).toMatchObject({ yes: false });
    expect(yesNeed({ do: 'append', in: 'notes' }, { job: 'asked', exists: true })).toBeNull();
    expect(yesNeed({ do: 'move', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
    expect(yesNeed({ do: 'write', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
    expect(yesNeed({ do: 'delete', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
    expect(NOTE_JOB_DONE_WORDS).toContain('add a line to a note');
    expect(NOTE_JOB_YES_WORDS).not.toContain('add a line');
  });

  it('the Brain\'s add_to_note row does not ask first, and says it reads back what it added', () => {
    const row = SKILL_BOOK.rows.find((r) => r.name === 'add_to_note')!;
    expect(row.confirm).toBeUndefined();
    expect(row.does).not.toMatch(/yes|asks/i);
    expect(row.does).toMatch(/says aloud/);
  });
});
