/**
 * A PASS NEVER WRITES PAST A HELD CHANGE, AND A REFUSED YES IS NEVER SAID AS DONE (found live). The
 * streamer said he switched from the Sicilian to the Caro-Kann; the
 * asked change of `chess.md` was held for his yes; a timed pass then re-filed `chess.md` from his sentence; at the yes
 * the held change was refused (`note_changed`) and the companion said the yes went through.
 * (1) While a change waits for the yes, a job the streamer did not ask for leaves that note alone: write, append, move
 *     (from or to) and delete are refused `held_for_the_yes`; any other note still files as before.
 * (2) The yes's line, the one the yes turn carries, says what was really done: a held change whose note changed is
 *     said as not done, with its reason, and is never applied.
 * A real memory file, real folders and the real gate; the stand-ins are the data CLI's answer and the mic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobKind, NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { REFUSAL_WORDS } from './gate.js';
import { createSecondBrain, type SecondBrain } from './index.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
let answers: string[] = [];
const told: string[] = [];
const events: Array<Record<string, unknown>> = [];
let mic: ((transcript: string) => string | null) | null = null;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
const note = (rel: string) => join(roots().notes, ...rel.split('/'));
const seed = (rel: string, text: string) => { mkdirSync(join(note(rel), '..'), { recursive: true }); writeFileSync(note(rel), text); };
const text = (rel: string) => readFileSync(note(rel), 'utf8');
const say = (sentence: string): string | null => mic!(sentence);
const job = async (words: string, answer: string): Promise<void> => { answers.push(answer); brain.scientist.ask(words); await brain.scientist.idle(); };
const settled = async () => { await brain.scientist.idle(); await new Promise((r) => setTimeout(r, 150)); };
/**
 * How long a test waits for a change the scientist applies to land before it fails. `settled()` sleeps a fixed 150 ms
 * after `idle()`, which a loaded whole run outlasts (part 3 captured "T-spins." still on disk at 87% CPU). A positive
 * waits on its condition; a hold ("still X", a negative, exactly-once) keeps the sleep, which runs first.
 */
const LANDED_DEADLINE_MS = 2000;
const landed = (assertion: () => void) => vi.waitFor(assertion, { timeout: LANDED_DEADLINE_MS, interval: 5 });
const refusedHeld = () => events.filter((e) => e.evt === 'secondbrain.op-refused' && e.id !== undefined);

const CHESS = 'mind/games/chess';
const TETRIS = 'mind/games/tetris';
const CARO = `OP {"do":"write","in":"notes","path":"${CHESS}","title":"Chess","body":"I switched from the Sicilian to the Caro-Kann."}\nSAY Holding it.`;
const NOT_ASKED: JobKind[] = ['pass', 'learn', 'weekly', 'session-end'];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-pass-before-yes-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  answers = []; told.length = 0; events.length = 0; mic = null;
  brain = createSecondBrain({
    dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db),
    submit: async () => ({ ok: true, reply: answers.shift() ?? 'SAY Nothing to do.' }), isOn: () => true,
    report: (r) => { told.push(r.text); },
    log: (fields) => { events.push(fields); },
    hearMic: (settle) => { mic = settle; return () => { mic = null; }; },
  });
  await brain.start();
  seed(`${CHESS}.md`, '# Chess\n\nI play the Sicilian.\n');
  seed(`${TETRIS}.md`, '# Tetris\n\nT-spins.\n');
  await brain.rebuild();
});
afterEach(async () => {
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('(1) a pass leaves a note alone while its change waits for the yes', () => {
  it('the live case: the pass re-files chess before the yes; chess keeps its text, and the yes then applies the change', async () => {
    await job('change my chess note: I switched from the Sicilian to the Caro-Kann', CARO);
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    const pass = await brain.gate.apply({ do: 'write', in: 'notes', path: CHESS, title: 'Chess', body: 'Plays the Caro-Kann now.' }, { job: 'pass' });
    expect(pass).toMatchObject({ ok: false, why: 'held_for_the_yes' });
    expect(text(`${CHESS}.md`)).toMatch(/I play the Sicilian/);
    // Any other note still files with no ask, as the passes always did.
    expect(await brain.gate.apply({ do: 'write', in: 'notes', path: TETRIS, title: 'Tetris', body: 'T-spins and perfect clears.' }, { job: 'pass' })).toMatchObject({ ok: true });
    expect(say('Yes, change it.')).toMatch(/yes heard, changing notes\/mind\/games\/chess/);
    await settled();
    await landed(() => expect(text(`${CHESS}.md`)).toMatch(/Caro-Kann/));
    expect(refusedHeld()).toHaveLength(0);
  });

  it('every job the streamer did not ask for, and every way of changing the note, is refused while it waits', async () => {
    await job('change my chess note: I switched from the Sicilian to the Caro-Kann', CARO);
    const ops = [
      { do: 'write', in: 'notes', path: CHESS, title: 'Chess', body: 'x' },
      { do: 'append', in: 'notes', path: CHESS, line: 'x' },
      { do: 'move', in: 'notes', from: CHESS, to: 'mind/games/chess-two' },
      { do: 'move', in: 'notes', from: TETRIS, to: CHESS },
      { do: 'delete', in: 'notes', path: CHESS },
    ];
    for (const kind of NOT_ASKED) for (const op of ops) {
      expect(await brain.gate.apply(op, { job: kind, ...(kind === 'learn' ? { turn: 'mic' as const } : {}) }), `${kind} ${op.do} ${String(op.from ?? op.path)}`).toMatchObject({ ok: false, why: 'held_for_the_yes' });
    }
    expect(text(`${CHESS}.md`)).toMatch(/I play the Sicilian/);
    expect(existsSync(note(`${TETRIS}.md`))).toBe(true);
  });

  it('once the yes settled it, the note is a pass\'s to file again', async () => {
    await job('change my chess note: I switched from the Sicilian to the Caro-Kann', CARO);
    expect(say('No, leave it.')).toMatch(/not a yes/);
    await settled();
    expect(await brain.gate.apply({ do: 'append', in: 'notes', path: CHESS, line: 'Still the Sicilian.' }, { job: 'pass' })).toMatchObject({ ok: true });
  });
});

describe('(2) a refused yes is never said as done', () => {
  it('the note changed before the yes: the line says not done, with the reason, and nothing is applied', async () => {
    await job('change my chess note: I switched from the Sicilian to the Caro-Kann', CARO);
    seed(`${CHESS}.md`, '# Chess\n\nEdited by hand: the London.\n');
    const line = say('Yes.');
    expect(line).not.toMatch(/changing/);
    expect(line).toMatch(/not done/);
    expect(line).toContain(REFUSAL_WORDS.note_changed);
    expect(line).toMatch(/notes\/mind\/games\/chess/);
    await settled();
    expect(text(`${CHESS}.md`)).toMatch(/the London/);
    await landed(() => expect(refusedHeld()).toEqual([expect.objectContaining({ id: expect.any(String), why: 'note_changed' })]));
  });

  it('two held, one changed: the line says the one done and the one not done', async () => {
    // Two rewrites: an added line is no longer held.
    await job('change my chess and tetris notes', `${CARO.split('\n')[0]}\nOP {"do":"write","in":"notes","path":"${TETRIS}","title":"Tetris","body":"T-spins. Perfect clears too."}\nSAY Holding both.`);
    seed(`${CHESS}.md`, '# Chess\n\nEdited by hand: the London.\n');
    const line = say('Yes, both.');
    expect(line).toMatch(/changing notes\/mind\/games\/tetris/);
    expect(line).not.toMatch(/changing notes\/mind\/games\/chess/);
    expect(line).toMatch(/not done for notes\/mind\/games\/chess/);
    await settled();
    await landed(() => expect(text(`${TETRIS}.md`)).toMatch(/Perfect clears too/));
    expect(text(`${CHESS}.md`)).toMatch(/the London/);
  });
});
