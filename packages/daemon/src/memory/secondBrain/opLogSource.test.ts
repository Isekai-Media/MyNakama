/**
 * EVERY NOTE WRITE NAMES ITS SOURCE ROW, NEVER THE WORDS: the
 * log holds the id of the record row the op came from, and the op's kind and target, never the said text
 * itself. `secondbrain.op` and `secondbrain.op-refused` carry `row` (the Brain's row the job answers, or null with a
 * plain `source` when the job has none), the op's kind (`op`), and its target (`root`, `path`; `from` and `to` for a
 * move). The note's body, the spoken words and the job's words appear in neither line.
 * A real memory file, real folders and the real gate; the stand-ins are the data CLI's answers, the mic and the clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { createSecondBrain, type SecondBrain } from './index.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
const clock = 1_800_000_000_000;
let answers: string[] = [];
const events: Array<Record<string, unknown>> = [];
let mic: ((transcript: string) => string | null) | null = null;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
const note = (rel: string) => join(roots().notes, ...rel.split('/'));
const seed = (rel: string, text: string) => { mkdirSync(join(note(rel), '..'), { recursive: true }); writeFileSync(note(rel), text); };
const opLines = () => events.filter((e) => e.evt === 'secondbrain.op' || e.evt === 'secondbrain.op-refused');

// Words that must never reach a log line: a note's body, the job's words (the streamer's own), a sentence on the mic.
const BODY = 'Marmalade the cat sleeps on the radiator';
const ASKED = 'please keep that my cat is called Marmalade';
const SPOKEN = 'Yes, go ahead and move it please';
const ROW = 'req-7f3a';
const noWords = () => {
  const all = JSON.stringify(opLines());
  for (const words of [BODY, ASKED, SPOKEN, 'Marmalade', 'radiator', 'go ahead']) expect(all).not.toContain(words);
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-op-log-source-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  answers = []; events.length = 0; mic = null;
  brain = createSecondBrain({
    dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db),
    submit: async () => ({ ok: true, reply: answers.shift() ?? 'SAY Nothing to do.' }),
    isOn: () => true, now: () => clock,
    report: () => undefined,
    log: (fields) => { events.push(fields); },
    hearMic: (settle) => { mic = settle; return () => { mic = null; }; },
  });
  await brain.start();
  seed('mind/pets/cat.md', `# Cat\n\n${BODY}.\n`);
  await brain.rebuild();
});
afterEach(async () => {
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('secondbrain.op and op-refused name the source row, the kind and the target, never the words', () => {
  it('an applied write of an asked job: row, kind, root and path; no body, no asked words', async () => {
    answers.push(`OP {"do":"write","in":"notes","path":"mind/pets/dog","title":"Dog","body":"${BODY}, and the dog too."}\nSAY Kept.`);
    brain.scientist.ask(ASKED, ROW);
    await brain.scientist.idle();
    expect(opLines()).toEqual([expect.objectContaining({ evt: 'secondbrain.op', row: ROW, op: 'write', root: 'notes', path: 'mind/pets/dog' })]);
    noWords();
  });

  it('a refused op of an asked job: row, kind and target, with its reason', async () => {
    answers.push('OP {"do":"delete","in":"notebook","path":"Marmalade the cat sleeps on the radiator"}\nSAY Tried.');
    brain.scientist.ask(ASKED, ROW);
    await brain.scientist.idle();
    const [line] = opLines();
    expect(line).toMatchObject({ evt: 'secondbrain.op-refused', row: ROW, op: 'delete', root: 'notebook' });
    expect(typeof line!.why).toBe('string');
    noWords(); // a path that is not a path (here, the note's own words) is never logged as the target
  });

  it('a held move settled by the yes keeps its row to the end: kind, from and to; no spoken words', async () => {
    answers.push('OP {"do":"move","in":"notes","from":"mind/pets/cat","to":"mind/home/cat"}\nSAY Holding it.');
    brain.scientist.ask(ASKED, ROW);
    await brain.scientist.idle();
    expect(mic!(SPOKEN)).toMatch(/yes heard/);
    await brain.settled();
    expect(opLines()).toEqual([expect.objectContaining({ evt: 'secondbrain.op', row: ROW, op: 'move', root: 'notes', from: 'mind/pets/cat', to: 'mind/home/cat' })]);
    noWords();
  });

  it('a held change refused at the yes (its note changed) names the row, kind and target', async () => {
    // A rewrite, not an append: an added line is no longer held.
    answers.push(`OP {"do":"write","in":"notes","path":"mind/pets/cat","title":"Cat","body":"${BODY} every night."}\nSAY Holding it.`);
    brain.scientist.ask(ASKED, ROW);
    await brain.scientist.idle();
    seed('mind/pets/cat.md', '# Cat\n\nA newer text.\n');
    mic!(SPOKEN);
    await brain.settled();
    expect(opLines()).toEqual([expect.objectContaining({ evt: 'secondbrain.op-refused', why: 'note_changed', row: ROW, op: 'write', root: 'notes', path: 'mind/pets/cat' })]);
    noWords();
  });

  it('a session-end job has no source row: it says so plainly, with no id', async () => {
    answers.push('OP {"do":"write","in":"notes","path":"mind/pets/dog","title":"Dog","body":"A body."}\nSAY Folded.');
    db.startSession({ id: 'session-1', startedAt: clock - 60_000, source: 'streamerbot', platforms: ['twitch'], title: 'Cats', game: 'Chat' } as never);
    db.mic({ type: 'mic.sentence', id: 'm1', at: clock - 30_000, heardAt: clock - 30_000, fate: 'answered', text: `${SPOKEN}, ${BODY}.`, personaId: 'p1' } as never);
    brain.scientist.sessionEnded('session-1');
    await brain.scientist.idle();
    const lines = opLines();
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatchObject({ row: null, source: 'session-end job: no source row', job: 'session-end' });
    noWords();
  });

  it('a job with no source row says so plainly and makes up no id', async () => {
    answers.push('OP {"do":"write","in":"notes","path":"mind/pets/dog","title":"Dog","body":"A body."}\nSAY Kept.');
    brain.scientist.ask(ASKED); // handed over with no Brain row
    await brain.scientist.idle();
    const [line] = opLines();
    expect(line).toMatchObject({ evt: 'secondbrain.op', row: null, source: 'asked job: no source row', op: 'write', root: 'notes', path: 'mind/pets/dog' });
    noWords();
  });
});
