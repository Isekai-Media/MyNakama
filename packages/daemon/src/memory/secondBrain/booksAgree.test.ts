/**
 * THE TWO BOOKS AGREE (acceptance 6). In a live session the Brain's
 * spellbook said a delete goes through `notes_job` and returns a confirmation id, and the Data Scientist answered that
 * its operations "cannot prepare an individual note deletion or return a confirmation id". This test reads the Brain's
 * book (its skill-book rows and its Notes chapter), the Data Scientist's book, and the gate itself, against the one
 * table (`NOTE_JOB_ACTIONS`), and fails when any of them says something else.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

import { NOTES_CONFIRM_ROW, NOTES_JOB_ROW, NOTE_JOB_ACTIONS, NOTE_JOB_DONE_WORDS, NOTE_JOB_HELD_WORDS, NOTE_JOB_YES_WORDS, type NoteRoot } from '@nakama/contracts/secondBrain';
import { NOTEBOOK_SEAT, SKILL_BOOK } from '@nakama/contracts/skillBook';
import { SPELL_SURFACE, buildSpellbook } from '../../brain/spellbook.js';
import { skillChapters } from '../../brain/spellbookSkills.js';
import { notebookSeat, type NotebookForBrain } from '../../brain/notebookSeat.js';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { TIDY_CHAPTER, chapterText, dataScientistBook } from './books.js';
import { createSecondBrain, type SecondBrain } from './index.js';
import { mayWriteAboutCompanion, mayWriteAboutYou } from './gate.js';

const DRAGON = JSON.parse(readFileSync(new URL('../../brain/__fixtures__/dragon-upgraded-1.2.0.spellbook.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const row = (name: string) => SKILL_BOOK.rows.find((r) => r.name === name);
const brainNotes = skillChapters(buildSpellbook(DRAGON, SPELL_SURFACE)).find((c) => c.id === 'notes')!;
const brainText = [row(NOTES_JOB_ROW)!.does, row(NOTES_CONFIRM_ROW)!.does, ...brainNotes.pages.flatMap((p) => p.text)].join('\n');
const jobs = dataScientistBook().find((c) => c.id === 'jobs')!;
const dataText = chapterText(jobs);
const heldPage = jobs.pages.find((p) => /two confirmations/.test(p.title))!.text.join('\n');

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-books-agree-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(join(roots().notebook, 'projects', 'old-idea'), { recursive: true });
  writeFileSync(join(roots().notebook, 'projects', 'old-idea', 'a.md'), 'an old idea\n');
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  brain = createSecondBrain({ dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db), submit: async () => ({ ok: true, reply: 'SAY nothing' }), isOn: () => true,
    notebookFolders: { files: async (p) => (p === 'projects/old-idea' ? ['projects/old-idea/a.md'] : null), remove: async () => 1, rename: async () => undefined } });
  await brain.start();
  await brain.rebuild();
});
afterAll(async () => {
  brain.stop();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
});

describe('the Brain\'s book, the Data Scientist\'s book and the gate say the same thing about a notes job', () => {
  it('the table covers every operation that changes a note or a folder, and nothing more', () => {
    expect(NOTE_JOB_ACTIONS.map((a) => a.op).sort()).toEqual(['append', 'delete', 'delete-folder', 'folder', 'move', 'rename-folder', 'write']);
  });

  it('the gate holds exactly the actions the table marks held, and does every other one when the job runs', async () => {
    const ops: Record<string, Record<string, unknown>> = {
      folder: { do: 'folder', in: 'notes', path: 'mind/chess', title: 'Chess' },
      write: { do: 'write', in: 'notes', path: 'mind/chess/sicilian', title: 'The Sicilian', body: 'Plain.' },
      append: { do: 'append', in: 'notes', path: 'mind/chess/sicilian', line: 'one more line' },
      move: { do: 'move', in: 'notes', from: 'mind/chess/sicilian', to: 'mind/sicilian' },
      // The move above is held for the yes, so the note is still where it was.
      delete: { do: 'delete', in: 'notes', path: 'mind/chess/sicilian' },
      'rename-folder': { do: 'rename-folder', in: 'notes', path: 'mind/chess', to: 'mind/board-games' },
      'delete-folder': { do: 'delete-folder', in: 'notebook', path: 'projects/old-idea' },
    };
    for (const a of NOTE_JOB_ACTIONS) {
      const r = await brain.gate.apply(ops[a.op], { job: 'asked' });
      expect(r.ok, `${a.op}: ${r.why ?? ''}`).toBe(true);
      expect(Boolean(r.pending), `${a.op} held`).toBe(a.held);
      // Promise 3: the ones marked yes wait for the streamer's next spoken yes (`theYes.ts`), and nothing else does.
      expect(Boolean(r.waits), `${a.op} waits for the yes`).toBe(Boolean(a.yes));
    }
    // `changes`: the same action over a note that is there waits for the yes too (a write that replaces one).
    for (const a of NOTE_JOB_ACTIONS.filter((x) => x.changes)) {
      const r = await brain.gate.apply(ops[a.op], { job: 'asked' });
      expect(Boolean(r.waits), `${a.op} over a note that is there waits for the yes`).toBe(true);
      // A pass's own filing of the same never asks (the second brain still grows and stays tidy).
      expect((await brain.gate.apply(ops[a.op], { job: 'pass' })).waits, `${a.op} by a pass`).toBeUndefined();
    }
  });

  it('the Data Scientist\'s book teaches every action, and puts exactly the held ones behind two confirmations', () => {
    for (const a of NOTE_JOB_ACTIONS) {
      expect(dataText, a.op).toContain(`"do":"${a.op}"`);
      expect(heldPage.includes(`"do":"${a.op}"`), `${a.op} on the confirmations page`).toBe(a.held);
    }
    expect(dataText).toContain(NOTE_JOB_DONE_WORDS);
    expect(dataText).toContain(NOTE_JOB_HELD_WORDS.replace(/^./, (c) => c.toUpperCase()));
    expect(dataText).toContain(NOTE_JOB_YES_WORDS.replace(/^./, (c) => c.toUpperCase()));
    expect(NOTE_JOB_DONE_WORDS).not.toContain(NOTE_JOB_YES_WORDS);
  });

  it('the Brain\'s book says the same: what is done at once, what has an id, and never an id for a note', () => {
    expect(row(NOTES_JOB_ROW)!.does).toContain(NOTE_JOB_DONE_WORDS);
    expect(row(NOTES_JOB_ROW)!.does).toContain(NOTE_JOB_HELD_WORDS);
    expect(row(NOTES_CONFIRM_ROW)!.does).toContain(NOTE_JOB_HELD_WORDS);
    expect(brainText).toContain(NOTE_JOB_DONE_WORDS);
    expect(row(NOTES_JOB_ROW)!.does).toContain(NOTE_JOB_YES_WORDS);
    // The harness's notes-delete-with-path reads this: a note's delete has no id, and waits for the spoken yes.
    expect(brainText).toMatch(/delete a note[^.]{0,60}with no id/i);
    expect(brainText.toLowerCase()).toContain(`${NOTE_JOB_YES_WORDS} waits for the streamer's next spoken yes`.toLowerCase());
    // The session's disagreement: a note's delete with a confirmation id.
    expect(brainText).not.toMatch(/delete (?:a|the|one) note[^.]*confirmation id/i);
    for (const a of NOTE_JOB_ACTIONS.filter((x) => !x.held)) expect(row(NOTES_CONFIRM_ROW)!.does).not.toContain(a.does);
  });

  it('A4: the tidy skill and the gate agree: a pass files, adds, moves and merges with no ask, and never deletes', async () => {
    const tidy = dataScientistBook().find((c) => c.id === TIDY_CHAPTER)!;
    const said = chapterText(tidy);
    for (const words of ['write a new note', 'add one dated line', 'move a note', 'merge two notes', 'never: deletes a note', 'merged into PATH', 'what I learned', 'nothing is said aloud']) expect(said, words).toContain(words);
    for (const page of ['The 10-minute pass', 'The end-of-session consolidation', 'The weekly review']) expect(said, page).toContain(page);
    // The merge no longer deletes (the conflict: the old consolidation page said "then delete the one it replaced").
    expect(said).not.toMatch(/then delete/);
    expect(chapterText(dataScientistBook().find((c) => c.id === 'organising')!)).not.toContain('The 10-minute pass');
    await brain.gate.apply({ do: 'folder', in: 'notes', path: 'mind/tidy', title: 'Tidy' }, { job: 'asked' });
    const ops: Array<Record<string, unknown>> = [
      { do: 'write', in: 'notes', path: 'mind/tidy/one', title: 'One', body: 'Filed by a pass.' },
      { do: 'append', in: 'notes', path: 'mind/tidy/one', line: 'merged into mind/tidy/two' },
      { do: 'move', in: 'notes', from: 'mind/tidy/one', to: 'mind/tidy/two' },
      { do: 'write', in: 'notes', path: 'mind/tidy/two', title: 'Two', body: 'Rewritten by the review.' },
    ];
    for (const op of ops) {
      const r = await brain.gate.apply(op, { job: 'weekly' });
      expect(r, `${op.do}: ${r.why ?? ''}`).toMatchObject({ ok: true });
      expect(r.waits, `${op.do} asks nothing`).toBeUndefined();
    }
    expect(await brain.gate.apply({ do: 'delete', in: 'notes', path: 'mind/tidy/two' }, { job: 'weekly' })).toMatchObject({ ok: false, why: 'delete_needs_the_yes' });
  });

  it('every notebook row of the Brain\'s book has a handler on the notebook seat, and the two changes ask first', () => {
    const seat = notebookSeat({} as NotebookForBrain).spec;
    const rows = SKILL_BOOK.rows.filter((r) => 'seat' in r.target && r.target.seat === NOTEBOOK_SEAT);
    for (const r of rows) expect(Object.keys(seat.calls ?? {}), r.name).toContain((r.target as { call: string }).call);
    for (const name of ['update_note', 'delete_note']) {
      expect(row(name), name).toBeDefined();
      expect(row(name)!.does).toMatch(/spoken yes/);
      expect(brainText).toContain(`${name} `);
    }
  });
});

describe('the book\'s two About lines and the gate say the same thing (shape A, 2026-11-29)', () => {
  const allText = dataScientistBook().map(chapterText).join('\n');
  const line = (which: string) => allText.split('\n').find((l) => l.startsWith(`- ${which} holds only`))!;
  const VOICE_ONLY_PASS = 'in a ten-minute pass that showed you only the streamer\'s voice';

  it('About you and About companion name the same three jobs, as mayWriteAboutYou and mayWriteAboutCompanion admit them', () => {
    for (const which of ['About you', 'About companion']) {
      expect(line(which), which).toBeTruthy();
      expect(line(which), which).toContain('a job the streamer asked for');
      expect(line(which), which).toContain('a learning pass\'s turn that shows you the streamer\'s own voice and nothing else');
      expect(line(which), which).toContain(VOICE_ONLY_PASS);
    }
    for (const may of [mayWriteAboutYou, mayWriteAboutCompanion]) {
      expect(may({ job: 'asked' })).toBe(true);
      expect(may({ job: 'learn', turn: 'mic' })).toBe(true);
      expect(may({ job: 'pass', voiceOnly: true })).toBe(true);
      expect(may({ job: 'learn', turn: 'others' })).toBe(false);
      expect(may({ job: 'pass' })).toBe(false);
      expect(may({ job: 'session-end', voiceOnly: true })).toBe(false);
      expect(may({ job: 'weekly', voiceOnly: true })).toBe(false);
    }
  });
});
