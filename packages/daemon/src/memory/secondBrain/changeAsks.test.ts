/**
 * PROMISE 3, A CHANGE ASKS TOO: deletes and updates both wait for a confirming yes. A notes job the streamer asked for that changes, rewrites,
 * renames or moves a note that is already there is held for the streamer's next spoken yes, as a delete is. A new note
 * the streamer asked for, and the passes filing what they learned, still land with no ask, so the second brain grows.
 * A real memory file, real folders and the real gate; the stand-ins are the data CLI's answer and the mic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { createSecondBrain, type SecondBrain } from './index.js';
import { yesNeed } from './theYes.js';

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
const applied = (op: string) => events.filter((e) => e.evt === 'secondbrain.op' && e.op === op);

const SCHEDULE = 'mind/streaming/schedule';
const REWRITE = `OP {"do":"write","in":"notes","path":"${SCHEDULE}","title":"Streaming Schedule","body":"Streams at nine PM on Fridays."}\nSAY Changed it.`;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-change-asks-'));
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
  seed(`${SCHEDULE}.md`, '# Streaming Schedule\n\nStreams at eight PM on Saturdays.\n');
  await brain.rebuild();
});
afterEach(async () => {
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('the rule, stated once', () => {
  // Re-pinned: an added line is not held; a rewrite and a move are.
  it('an asked change of a note that is there is held; an added line, a new note and a pass are not', () => {
    for (const op of ['write', 'move']) expect(yesNeed({ do: op, in: 'notes' }, { job: 'asked', exists: true }), op).toBe('hold');
    expect(yesNeed({ do: 'append', in: 'notes' }, { job: 'asked', exists: true })).toBeNull();
    expect(yesNeed({ do: 'write', in: 'notes' }, { job: 'asked', exists: false })).toBeNull();
    for (const job of ['pass', 'weekly', 'session-end', 'learn'] as const) {
      for (const op of ['write', 'append', 'move']) expect(yesNeed({ do: op, in: 'notes' }, { job, exists: true }), `${job} ${op}`).toBeNull();
    }
  });
});

describe('criterion 1: a change asks', () => {
  it('a rewrite of an existing note does not land before the yes, and lands after it', async () => {
    await job('change my streaming schedule note to nine PM Fridays', REWRITE);
    expect(text(`${SCHEDULE}.md`)).toMatch(/eight PM on Saturdays/);
    expect(applied('write')).toHaveLength(0);
    // The Brain is told it waits, with the edit restated, so it can ask "are you sure"; never that it was done.
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    expect(told.at(-1)).toMatch(/nine PM on Fridays/);
    expect(told.at(-1)).not.toMatch(/done: write/);
    expect(say('Yes, change it.')).toMatch(/yes heard/);
    await settled();
    await landed(() => expect(text(`${SCHEDULE}.md`)).toMatch(/nine PM on Fridays/));
    expect(applied('write')).toHaveLength(1);
  });

  // Re-pinned: an added line loses nothing, so it is done at once.
  it('an added line to a note the streamer named is done at once, with no yes', async () => {
    await job('add to my schedule note: no stream on holidays', `OP {"do":"append","in":"notes","path":"${SCHEDULE}","line":"no stream on holidays"}\nSAY Added.`);
    expect(text(`${SCHEDULE}.md`)).toMatch(/no stream on holidays/);
    expect(told.at(-1)).not.toMatch(/waits for the streamer's spoken yes/);
  });

  it('a move (a rename) of a note asks first', async () => {
    await job('rename the schedule note to times', `OP {"do":"move","in":"notes","from":"${SCHEDULE}","to":"mind/streaming/times"}\nSAY Moved.`);
    expect(existsSync(note(`${SCHEDULE}.md`))).toBe(true);
    expect(existsSync(note('mind/streaming/times.md'))).toBe(false);
    expect(say('Yeah, go ahead.')).toMatch(/yes heard/);
    await settled();
    await landed(() => expect(existsSync(note('mind/streaming/times.md'))).toBe(true)); // the move is one rename: once the new name is there, the old is gone
    expect(existsSync(note(`${SCHEDULE}.md`))).toBe(false);
  });

  it('a non-yes drops it: "I would say maybe add it for like nine PM" stays a no', async () => {
    await job('change my streaming schedule note to nine PM Fridays', REWRITE);
    expect(say('I would say maybe add it for like nine PM, ten AM.')).toMatch(/not a yes/);
    await settled();
    expect(text(`${SCHEDULE}.md`)).toMatch(/eight PM on Saturdays/);
    expect(say('Yes.')).toMatch(/no change waits for a yes, so nothing was changed/); // told so
    await settled();
    expect(text(`${SCHEDULE}.md`)).toMatch(/eight PM on Saturdays/);
  });
});

describe('criterion 2: the second brain still grows', () => {
  it('a new note the streamer asked for lands with no ask', async () => {
    await job('make a note about my cat Mochi', 'OP {"do":"write","in":"notes","path":"mind/streaming/mochi","title":"Mochi","body":"The cat on stream."}\nSAY Made it.');
    expect(existsSync(note('mind/streaming/mochi.md'))).toBe(true);
    expect(told.at(-1)).toMatch(/done: write/);
    expect(told.at(-1)).not.toMatch(/waits for the streamer's spoken yes/);
  });

  it('a pass\'s own filing, an append or a rewrite, lands with no ask', async () => {
    const a = await brain.gate.apply({ do: 'append', in: 'notes', path: SCHEDULE, line: 'raided by a friend' }, { job: 'pass' });
    expect(a).toMatchObject({ ok: true });
    expect(a.waits).toBeUndefined();
    const w = await brain.gate.apply({ do: 'write', in: 'notes', path: SCHEDULE, title: 'Streaming Schedule', body: 'Weekly review: Saturdays.' }, { job: 'weekly' });
    expect(w).toMatchObject({ ok: true });
    expect(w.waits).toBeUndefined();
    expect(text(`${SCHEDULE}.md`)).toMatch(/Weekly review: Saturdays/);
  });
});

describe('addendum A1, A2: who started it decides, and the security limits stand', () => {
  it('a pass re-files a note with no ask, and its text, header and source are the same bytes afterwards', async () => {
    const before = '---\ntitle: Odd claims\nsource: stream\nwritten_by: data-scientist\n---\n# Odd claims\n\nA viewer said so.\n';
    seed('mind/streaming/odd-claims.md', before);
    for (const job of ['pass', 'weekly', 'session-end'] as const) {
      const from = job === 'pass' ? 'mind/streaming/odd-claims' : job === 'weekly' ? 'mind/claims/odd-claims' : 'mind/odd-claims';
      const to = job === 'pass' ? 'mind/claims/odd-claims' : job === 'weekly' ? 'mind/odd-claims' : 'mind/streaming/odd-claims';
      const r = await brain.gate.apply({ do: 'move', in: 'notes', from, to }, { job });
      expect(r, job).toMatchObject({ ok: true });
      expect(r.waits, job).toBeUndefined();
      expect(readFileSync(note(`${to}.md`), 'utf8'), job).toBe(before);
    }
  });

  it('the same move asked for by the streamer asks first', async () => {
    const r = await brain.gate.apply({ do: 'move', in: 'notes', from: SCHEDULE, to: 'mind/times' }, { job: 'asked' });
    expect(r.waits).toMatchObject({ action: 'move', said: `move notes/${SCHEDULE} to notes/mind/times` });
    expect(existsSync(note(`${SCHEDULE}.md`))).toBe(true);
  });

  it('a pass never deletes, even to finish a merge', async () => {
    for (const job of ['pass', 'weekly', 'session-end', 'learn'] as const) {
      expect(await brain.gate.apply({ do: 'delete', in: 'notes', path: SCHEDULE }, { job, ...(job === 'learn' ? { turn: 'mic' as const } : {}) }), job).toMatchObject({ ok: false, why: 'delete_needs_the_yes' });
    }
    expect(existsSync(note(`${SCHEDULE}.md`))).toBe(true);
  });

  it('a line added to a note the same asked job just made is still the new note: no ask', async () => {
    await job('make a note about Mochi and add that she sleeps a lot', [
      'OP {"do":"write","in":"notes","path":"mind/streaming/mochi","title":"Mochi","body":"The cat on stream."}',
      'OP {"do":"append","in":"notes","path":"mind/streaming/mochi","line":"She sleeps a lot."}',
      'SAY Made it.',
    ].join('\n'));
    expect(text('mind/streaming/mochi.md')).toMatch(/She sleeps a lot/);
    expect(told.at(-1)).not.toMatch(/waits for the streamer's spoken yes/);
  });
});

describe('criterion 3: a held change can not go stale', () => {
  it('a note that changed between the hold and the yes refuses the held change', async () => {
    await job('change my streaming schedule note to nine PM Fridays', REWRITE);
    // A pass leaves the note alone while the change waits (`passBeforeYes.test.ts`); the streamer edits it by hand.
    expect(await brain.gate.apply({ do: 'append', in: 'notes', path: SCHEDULE, line: 'filed by the pass' }, { job: 'pass' })).toMatchObject({ ok: false, why: 'held_for_the_yes' });
    seed(`${SCHEDULE}.md`, '# Streaming Schedule\n\nStreams at eight PM on Saturdays.\n\nedited by hand\n');
    // The yes's own line says it was not done, and why: never that it is being changed.
    const line = say('Yes, change it.');
    expect(line).toMatch(/yes heard/);
    expect(line).toMatch(/not done for notes\/mind\/streaming\/schedule: .*changed after/);
    expect(line).not.toMatch(/changing/);
    await settled();
    expect(text(`${SCHEDULE}.md`)).toMatch(/edited by hand/);
    expect(text(`${SCHEDULE}.md`)).not.toMatch(/filed by the pass/);
    expect(text(`${SCHEDULE}.md`)).not.toMatch(/nine PM on Fridays/);
  });
});
