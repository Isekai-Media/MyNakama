/**
 * NOTES WAIT FOR THE YES, ruling B.
 * Live on the fed6c1e1 exe: the ten-minute pass re-filed the streamer's spoken ask ("make a note called Chess that
 * says I play the Sicilian"), which an asked job had already filed as `mind/chess`, as a NEW note `mind/games/chess`,
 * before any change was held; the gate applied it and logged it `secondbrain.op job: pass`.
 * (B1) A note already there is changed, appended to, moved or deleted only on the streamer's yes, whatever the job: an
 *      asked one is held; any other is refused (`op-refused`), never applied and never logged as `secondbrain.op`.
 * (B2) A pass never re-files the rows an asked job took as its source: the daemon keeps them out of its window.
 * (B3) A pass may still add a new note. Kept: the About notes' carve-out and the asked add of a new note.
 * The B2-only ruling: B2 ships ON; B1 ships behind one switch (`NOTES_B1`, `theYes.ts`), OFF until
 * it is decided, so the passes file, append, move and merge as before. The B1 block below runs with the switch ON.
 * A real memory file, real folders and the real gate; the stand-ins are the data CLI's answers and the mic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PASS_EVERY_MS, type JobKind, type NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { ASKED_SOURCE_WINDOW_MS } from './jobs.js';
import { NOTES_B1, yesNeed } from './theYes.js';
import { createSecondBrain, type SecondBrain } from './index.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
let now: number;
let on = false;
let answers: string[] = [];
const prompts: Array<{ channel: 'data' | 'voice'; prompt: string }> = [];
const events: Array<Record<string, unknown>> = [];
let mic: ((transcript: string) => string | null) | null = null;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
const note = (rel: string) => join(roots().notes, ...rel.split('/'));
const seed = (rel: string, text: string) => { mkdirSync(join(note(rel), '..'), { recursive: true }); writeFileSync(note(rel), text); };
const text = (rel: string) => readFileSync(note(rel), 'utf8');
const answer = (channel: 'data' | 'voice') => async (prompt: string) => {
  prompts.push({ channel, prompt });
  return { ok: true, reply: answers.shift() ?? 'SAY Nothing to keep.' };
};
/** The streamer's own sentence, sent to the companion (a mic row the record keeps). */
const sent = (id: string, words: string, ts = now) =>
  db.mic({ type: 'mic.sentence', id, at: ts, heardAt: ts, fate: 'answered', text: words, personaId: 'p1' });
const asked = async (words: string, reply: string): Promise<void> => { answers.push(reply); brain.scientist.ask(words); await brain.scientist.idle(); };
const tenMinutePass = async () => { on = true; now += PASS_EVERY_MS; brain.scientist.tick(); await brain.scientist.idle(); on = false; };
const applied = (path: string) => events.filter((e) => e.evt === 'secondbrain.op' && e.path === path);
const refusedAt = (path: string) => events.filter((e) => e.evt === 'secondbrain.op-refused' && e.path === path);

const CHESS = 'mind/chess';
/** How long a test waits for a held change to land on disk after the yes before it fails (a fixed sleep loses under load). */
const LANDED_DEADLINE_MS = 2000;
const NOT_ASKED: JobKind[] = ['pass', 'learn', 'weekly', 'session-end'];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-notes-wait-yes-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  now = 1_800_000_000_000;
  on = false; answers = []; prompts.length = 0; events.length = 0; mic = null;
  brain = createSecondBrain({
    dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db),
    submit: answer('data'), submitVoice: answer('voice'), isOn: () => on, allow: () => true, now: () => now,
    log: (fields) => { events.push(fields); },
    hearMic: (settle) => { mic = settle; return () => { mic = null; }; },
  });
  await brain.start();
  seed(`${CHESS}.md`, '# Chess\n\nThe streamer plays the Sicilian.\n');
  await brain.rebuild();
  await brain.general.edit('you', '# About you\n\nHas a cat named Mochi.');
});
afterEach(async () => {
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('the B1 switch: shipped OFF, so the passes work as before', () => {
  it('is off by default, and the rule table then lets every job that is not asked change a note already there', () => {
    expect(NOTES_B1.on).toBe(false);
    for (const job of NOT_ASKED) for (const op of ['write', 'append', 'move']) expect(yesNeed({ do: op, in: 'notes' }, { job, exists: true }), `${job} ${op}`).toBeNull();
    expect(yesNeed({ do: 'write', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
    expect(yesNeed({ do: 'delete', in: 'notes' }, { job: 'pass' })).toBe('hold');
  });

  it('with it off, a pass, the weekly review, a session end and a learning pass each change, append to and move an existing note', async () => {
    for (const job of NOT_ASKED) {
      expect(await brain.gate.apply({ do: 'append', in: 'notes', path: CHESS, line: `${job} was here.` }, { job }), job).toMatchObject({ ok: true });
    }
    expect(await brain.gate.apply({ do: 'write', in: 'notes', path: CHESS, title: 'Chess', body: 'Rewritten by the review.' }, { job: 'weekly' })).toMatchObject({ ok: true });
    expect(await brain.gate.apply({ do: 'move', in: 'notes', from: CHESS, to: 'mind/games/chess' }, { job: 'session-end' })).toMatchObject({ ok: true });
    expect(text('mind/games/chess.md')).toMatch(/Rewritten by the review/);
    expect(events.some((e) => e.why === 'note_needs_the_yes')).toBe(false);
  });
});

describe('B1 (switch ON): a note already there changes only on the yes, whatever the job', () => {
  beforeEach(() => { NOTES_B1.on = true; });
  afterEach(() => { NOTES_B1.on = false; });
  it('every job the streamer did not ask for is refused a write, append or move of an existing note, and it is logged op-refused', async () => {
    for (const job of NOT_ASKED) {
      events.length = 0;
      const ops = [
        { do: 'write', in: 'notes', path: CHESS, title: 'Chess', body: 'Plays the Caro-Kann now.' },
        { do: 'append', in: 'notes', path: CHESS, line: 'Also plays the London.' },
        { do: 'move', in: 'notes', from: CHESS, to: 'mind/chess-openings' },
      ];
      for (const op of ops) {
        const r = await brain.gate.apply(op, { job });
        expect(r, `${job} ${op.do}`).toMatchObject({ ok: false, why: 'note_needs_the_yes' });
      }
      expect(applied(CHESS), job).toEqual([]);
      expect(refusedAt(CHESS).length, job).toBe(2); // the write and the append; the move is logged by its `from`
      expect(events.some((e) => e.evt === 'secondbrain.op-refused' && e.why === 'note_needs_the_yes' && e.op === 'move'), job).toBe(true);
    }
    expect(text(`${CHESS}.md`)).toMatch(/plays the Sicilian/);
    expect(existsSync(note('mind/chess-openings.md'))).toBe(false);
  });

  it('a delete by any job the streamer did not ask for is refused, and the note stays', async () => {
    for (const job of NOT_ASKED) expect(await brain.gate.apply({ do: 'delete', in: 'notes', path: CHESS }, { job }), job).toMatchObject({ ok: false });
    expect(existsSync(note(`${CHESS}.md`))).toBe(true);
    expect(applied(CHESS)).toEqual([]);
  });

  it('an asked change is held, not applied; after the yes it lands exactly once', async () => {
    await asked('change my chess note: I switched to the Caro-Kann',
      `OP {"do":"write","in":"notes","path":"${CHESS}","title":"Chess","body":"The streamer plays the Caro-Kann."}\nSAY Holding it.`);
    expect(text(`${CHESS}.md`)).toMatch(/Sicilian/);
    expect(applied(CHESS)).toEqual([]);
    expect(mic!('yes, change it')).toMatch(/changing notes\/mind\/chess/);
    await brain.scientist.idle();
    await vi.waitFor(() => expect(text(`${CHESS}.md`)).toMatch(/Caro-Kann/), { timeout: LANDED_DEADLINE_MS, interval: 5 });
    await new Promise((r) => setTimeout(r, 150)); // "exactly once" is a hold check: a late second apply gets its window
    expect(applied(CHESS).length).toBe(1);
  });
});

describe('B3 and what is kept: a pass still adds; the About carve-out and the asked add stand', () => {
  it('a pass adds a new note, and what the same job adds to it lands too', async () => {
    const made = new Set<string>();
    expect(await brain.gate.apply({ do: 'write', in: 'notes', path: 'mind/war-dogs', title: 'War Dogs', body: 'A squad shooter.' }, { job: 'pass', made })).toMatchObject({ ok: true });
    expect(await brain.gate.apply({ do: 'append', in: 'notes', path: 'mind/war-dogs', line: 'Played on Fridays.' }, { job: 'pass', made })).toMatchObject({ ok: true });
    expect(text('mind/war-dogs.md')).toMatch(/Played on Fridays/);
  });

  it('About you still grows from a voice-only pass and a learning mic turn, with no yes', async () => {
    expect(await brain.gate.apply({ do: 'append', in: 'notes', path: 'general/about-you', line: 'Plays the Caro-Kann.' }, { job: 'pass', voiceOnly: true })).toMatchObject({ ok: true });
    expect(await brain.gate.apply({ do: 'append', in: 'notes', path: 'general/about-you', line: 'Streams on Fridays.' }, { job: 'learn', turn: 'mic' })).toMatchObject({ ok: true });
    expect(text('general/about-you.md')).toMatch(/Caro-Kann[\s\S]*Fridays/);
  });

  it('an asked add of a new note lands at once, with no hold', async () => {
    await asked('make a note called Tetris', 'OP {"do":"write","in":"notes","path":"mind/tetris","title":"Tetris","body":"Learning T-spins."}\nSAY Done.');
    expect(text('mind/tetris.md')).toMatch(/T-spins/);
    expect(applied('mind/tetris').length).toBe(1);
  });
});

describe('B2: a pass never re-files the rows an asked job took', () => {
  const ASK = 'Have your Data Scientist make a note called Chess that says I play the Sicilian.';
  const STRAY = 'OP {"do":"write","in":"notes","path":"mind/games/chess","title":"Chess","body":"The streamer plays the Sicilian."}\nSAY Filed.';

  it('the live case: the asked job files chess; the next pass is never shown the ask, and mind/games/chess is never made', async () => {
    rmSync(note(`${CHESS}.md`));
    await brain.rebuild();
    sent('m1', ASK);
    now += 2_000;
    await asked('make a note called Chess: the streamer plays the Sicilian', `OP {"do":"write","in":"notes","path":"${CHESS}","title":"Chess","body":"The streamer plays the Sicilian."}\nSAY Done.`);
    prompts.length = 0;
    answers.push(STRAY);
    await tenMinutePass();
    expect(prompts.some((p) => p.prompt.includes('make a note called Chess'))).toBe(false);
    expect(existsSync(note('mind/games/chess.md'))).toBe(false);
    expect(applied('mind/games/chess')).toEqual([]);
    answers.length = 0;
  });

  it('a sentence said after the ask is still read by the pass, and the new note it files lands', async () => {
    sent('m1', ASK);
    now += 2_000;
    await asked('make a note called Chess', 'SAY Already there.');
    now += 5_000;
    sent('m2', 'I am learning to juggle.');
    prompts.length = 0;
    answers.push('OP {"do":"write","in":"notes","path":"body/juggling","title":"Juggling","body":"The streamer is learning to juggle."}\nSAY Filed.');
    await tenMinutePass();
    const shown = prompts.map((p) => p.prompt).join('\n');
    expect(shown).toContain('I am learning to juggle.');
    expect(shown).not.toContain('make a note called Chess');
    expect(text('body/juggling.md')).toMatch(/juggle/);
  });

  it('a sentence said long before the ask is not taken by it', async () => {
    sent('m0', 'I love the Najdorf.');
    now += ASKED_SOURCE_WINDOW_MS + 5_000;
    sent('m1', ASK);
    now += 2_000;
    await asked('make a note called Chess', 'SAY Already there.');
    prompts.length = 0;
    await tenMinutePass();
    const shown = prompts.map((p) => p.prompt).join('\n');
    expect(shown).toContain('I love the Najdorf.');
    expect(shown).not.toContain('make a note called Chess');
  });

  it('a learning pass is not shown the taken rows either', async () => {
    sent('m1', ASK);
    now += 2_000;
    await asked('make a note called Chess', 'SAY Already there.');
    sent('m2', 'I am learning to juggle.');
    prompts.length = 0;
    brain.scientist.learn('button'); await brain.scientist.idle();
    const shown = prompts.map((p) => p.prompt).join('\n');
    expect(shown).toContain('I am learning to juggle.');
    expect(shown).not.toContain('make a note called Chess');
  });
});
