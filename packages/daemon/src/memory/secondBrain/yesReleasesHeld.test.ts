/**
 * A YES RELEASES THE HELD CHANGE IT ANSWERS.
 * Live: notes job 2's answer was thrown away (`cli/pty/injectReceiptWait.test.ts`), the Brain spent the streamer's yes
 * re-sending the job, and both yeses came before job 4 held its change, so neither settled anything and nothing said so.
 * (1) A job asked while another is in flight waits its turn, bounded: past `ASKED_START_WAIT_MS` it is a named failure
 *     the companion can say as it is, and nothing is held.
 * (2) One held change per ask: a re-sent ask replaces the earlier hold of the same note, said and logged, so one yes
 *     settles the one change; a yes that finds nothing held after an ask says so.
 * (3) A yes heard while the asked job is on its way is kept for it: the job's result is told first, then the yes
 *     settles its hold (`note-yes`) and the change is done.
 * A real memory file, real folders and the real gate; the stand-ins are the data CLI's answers, the mic and the clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { createSecondBrain, type SecondBrain } from './index.js';
import { ASKED_START_WAIT_MS, JOB_TOO_LATE } from './jobs.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
let clock = 1_800_000_000_000;
let answers: string[] = [];
let prompts = 0;
/** While set, every data turn waits for it: the job in flight is still on its way. */
let hold: Promise<void> | null = null;
let release: () => void = () => undefined;
const told: string[] = [];
const events: Array<Record<string, unknown>> = [];
let mic: ((transcript: string) => string | null) | null = null;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
const note = (rel: string) => join(roots().notes, ...rel.split('/'));
const seed = (rel: string, text: string) => { mkdirSync(join(note(rel), '..'), { recursive: true }); writeFileSync(note(rel), text); };
const text = (rel: string) => readFileSync(note(rel), 'utf8');
const say = (sentence: string): string | null => mic!(sentence);
const settled = async () => { await brain.settled(); };
const evts = (name: string) => events.filter((e) => e.evt === name);
const block = () => { hold = new Promise<void>((r) => { release = () => { hold = null; r(); }; }); };
/** Until the job in flight has sent its turn (the index is rebuilt first). */
const untilSent = async (n: number) => { for (let i = 0; i < 200 && prompts < n; i++) await new Promise((r) => setTimeout(r, 5)); expect(prompts).toBe(n); };

const CHESS = 'mind/games/chess';
const CARO = `OP {"do":"write","in":"notes","path":"${CHESS}","title":"Chess","body":"I switched from the Sicilian to the Caro-Kann."}\nSAY Holding it.`;
const ASK = 'change my chess note: I switched from the Sicilian to the Caro-Kann';

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-yes-releases-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  answers = []; prompts = 0; hold = null; told.length = 0; events.length = 0; mic = null;
  brain = createSecondBrain({
    dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db),
    submit: async () => { prompts++; if (hold) await hold; return { ok: true, reply: answers.shift() ?? 'SAY Nothing to do.' }; },
    isOn: () => true, now: () => clock,
    // What the Brain was told, beside what the note held at that moment: the result comes before the yes's apply.
    report: (r) => { told.push(`${r.text} [chess then: ${text(`${CHESS}.md`).includes('Caro-Kann') ? 'caro' : 'sicilian'}]`); },
    log: (fields) => { events.push(fields); },
    hearMic: (settle) => { mic = settle; return () => { mic = null; }; },
  });
  await brain.start();
  seed(`${CHESS}.md`, '# Chess\n\nI play the Sicilian.\n');
  await brain.rebuild();
});
afterEach(async () => {
  release();
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('(1) a job asked while another is in flight waits its turn, bounded', () => {
  it('within the bound it runs after the job in flight and holds its change', async () => {
    block();
    answers.push('SAY Filed nothing.', CARO);
    brain.scientist.ask('tidy the games pillar');
    await untilSent(1);
    brain.scientist.ask(ASK);
    clock += ASKED_START_WAIT_MS - 1_000;
    release();
    await settled();
    expect(evts('secondbrain.job-too-late')).toHaveLength(0);
    expect(evts('secondbrain.note-held')).toHaveLength(1);
    expect(told.at(-1)).toMatch(/notes job 2: nothing was changed yet; waits for the streamer's spoken yes/);
  });

  it('past the bound it is a named failure the companion can say, and nothing is held or sent', async () => {
    block();
    answers.push('SAY Filed nothing.', CARO);
    brain.scientist.ask('tidy the games pillar');
    await untilSent(1);
    brain.scientist.ask(ASK);
    clock += ASKED_START_WAIT_MS + 1_000;
    release();
    await settled();
    expect(prompts).toBe(1);
    expect(evts('secondbrain.job-too-late')).toEqual([expect.objectContaining({ id: 2 })]);
    expect(told.at(-1)).toContain(`notes job 2 was not done: ${JOB_TOO_LATE}`);
    expect(evts('secondbrain.note-held')).toHaveLength(0);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
  });
});

describe('(2) one held change per ask, and a yes that finds none says so', () => {
  it('a re-sent ask replaces the earlier hold visibly; one yes settles the one change', async () => {
    answers.push(CARO, CARO);
    brain.scientist.ask(ASK);
    await settled();
    const first = evts('secondbrain.note-held')[0]!.id as string;
    brain.scientist.ask(ASK);
    await settled();
    const second = evts('secondbrain.note-held')[1]!.id as string;
    expect(evts('secondbrain.note-replaced')).toEqual([expect.objectContaining({ ids: [first], by: second })]);
    expect(told.at(-1)).toContain(`id ${second}, replaces the held change id ${first}`);
    expect(say('Yes, change it.')).toMatch(/yes heard, changing notes\/mind\/games\/chess/);
    await settled();
    expect(evts('secondbrain.note-yes')).toEqual([expect.objectContaining({ ids: [second] })]);
    expect(text(`${CHESS}.md`)).toMatch(/Caro-Kann/);
  });

  it('a yes after an ask that held nothing is told plainly that nothing was changed', async () => {
    answers.push('SAY Nothing to change.');
    brain.scientist.ask(ASK);
    await settled();
    const line = say('Yes, change it.');
    expect(line).toMatch(/no change waits for a yes, so nothing was changed/);
    expect(evts('secondbrain.note-yes-none')).toHaveLength(1);
  });

  it('a yes with no ask anywhere near it is a sentence like any other: no line', async () => {
    expect(say('Yes, I love it.')).toBeNull();
    expect(evts('secondbrain.note-yes-none')).toHaveLength(0);
  });
});

describe('(3) a yes heard while the asked job is on its way waits for it', () => {
  it('the live case: the yes comes before the hold; the result is told first, then the yes releases it', async () => {
    block();
    answers.push(CARO);
    brain.scientist.ask(ASK);
    await untilSent(1);
    const line = say('Yes, change it.');
    expect(line).toMatch(/yes heard while notes job 1 is still on its way; the yes is kept for it/);
    release();
    await settled();
    const held = evts('secondbrain.note-held')[0]!.id as string;
    expect(evts('secondbrain.note-yes')).toEqual([expect.objectContaining({ ids: [held] })]);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/the streamer already said yes while this job was on its way, so .*yes heard, changing notes\/mind\/games\/chess/);
    expect(told[0]).toMatch(/\[chess then: sicilian\]$/); // told before the change was applied
    expect(text(`${CHESS}.md`)).toMatch(/Caro-Kann/);
  });

  it('a yes kept for a job that is next in line is released when that job lands', async () => {
    block();
    answers.push('SAY Filed nothing.', CARO);
    brain.scientist.ask('tidy the games pillar');
    await untilSent(1);
    say('Okay, thanks.'); // the first job's own next sentence, not a yes: it was not about the chess change
    brain.scientist.ask(ASK);
    expect(say('Yes.')).toMatch(/yes heard while notes job 2 is still on its way; the yes is kept for it/);
    release();
    await settled();
    expect(evts('secondbrain.note-yes')).toHaveLength(1);
    expect(text(`${CHESS}.md`)).toMatch(/Caro-Kann/);
  });

  it('a sentence between the ask and the yes spoils it: no note-yes, and the change is said back', async () => {
    block();
    answers.push(CARO);
    brain.scientist.ask(ASK);
    await untilSent(1);
    say("What's chat saying?");
    say('Yes, change it.');
    release();
    await settled();
    expect(evts('secondbrain.note-yes')).toHaveLength(0);
    expect(evts('secondbrain.note-yes-early')).toHaveLength(0);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes: .*Say it back to them in one line and ask "are you sure"/);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
  });

  it('two asked jobs on their way are never both settled by one yes', async () => {
    const TETRIS = 'mind/games/tetris';
    seed(`${TETRIS}.md`, '# Tetris\n\nT-spins.\n');
    await brain.rebuild();
    block();
    // A rewrite, not an append: an added line is no longer held.
    answers.push(CARO, `OP {"do":"write","in":"notes","path":"${TETRIS}","title":"Tetris","body":"T-spins. Perfect clears too."}\nSAY Holding it.`);
    brain.scientist.ask(ASK);
    await untilSent(1);
    brain.scientist.ask('add perfect clears to my tetris note');
    say('Yes.');
    release();
    await settled();
    const settledIds = evts('secondbrain.note-yes').flatMap((e) => e.ids as string[]);
    expect(settledIds.length).toBeLessThanOrEqual(1);
    expect(text(`${TETRIS}.md`)).not.toMatch(/Perfect clears/);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
  });

  it('a heard-only "yes" (wake on, not woken) never reaches the yes: nothing is kept or settled, and the change is said back', async () => {
    // The seam is the page (`ui/src/voice/talkController.ts`: a heard-only sentence goes to HEARD_ROUTE, never
    // /converse) and the daemon's heard route (feature branch, pinned by `server/routes/avatarWake.test.ts`: no conversation,
    // so no mint). The second brain hears ONLY minted turns (`hearMic` / `memory/notebook/token.ts` `registerSettler`): a
    // heard-only yes is a sentence it is never handed, so here it is no call at all.
    block();
    answers.push(CARO);
    brain.scientist.ask(ASK);
    await untilSent(1);
    /* heard-only: "Yes, change it." goes to the heard route, never a mint */
    release();
    await settled();
    expect(evts('secondbrain.note-yes')).toHaveLength(0);
    expect(evts('secondbrain.note-yes-early')).toHaveLength(0);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
  });

  it('a sentence that is not a yes, said before the job lands, lets the kept yes go: the change waits for a new one', async () => {
    block();
    answers.push(CARO);
    brain.scientist.ask(ASK);
    await untilSent(1);
    say('Yes, change it.');
    say('Actually wait, let me think.');
    release();
    await settled();
    expect(evts('secondbrain.note-yes')).toHaveLength(0);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
  });

  it('the 60 s bound at the job\'s end: a job that lands 61 s after the yes is said back, not settled', async () => {
    block();
    answers.push(CARO);
    brain.scientist.ask(ASK);
    await untilSent(1);
    expect(say('Yes, change it.')).toMatch(/the yes is kept for it/);
    clock += 61_000;
    release();
    await settled();
    expect(evts('secondbrain.note-yes')).toHaveLength(0);
    expect(evts('secondbrain.note-yes-early-expired')).toHaveLength(1);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
  });

  it('the 60 s bound at the yes: a job with others ahead of it cannot promise to land in time, so the yes is not kept', async () => {
    block();
    answers.push('SAY Filed nothing.', 'SAY Filed nothing either.', CARO);
    brain.scientist.ask('tidy the games pillar');
    await untilSent(1);
    brain.scientist.ask('tidy the general pillar');
    say('Okay.');
    brain.scientist.ask(ASK); // third in line: one job running and one waiting ahead of it
    expect(say('Yes, change it.') ?? '').not.toMatch(/the yes is kept/);
    expect(evts('secondbrain.note-yes-early')).toHaveLength(0);
    release();
    await settled();
    expect(evts('secondbrain.note-yes')).toHaveLength(0);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
  });
});
