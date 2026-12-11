/**
 * PROMISE 3, THE YES. Two runs of the harness on a2fc374 showed
 * the hole: a `notes_job` the Brain handed over deleted three notes before the streamer's yes (run 1), and wrote a line
 * into the streamer's notebook with no yes at all (run 2). The gate only checked that the streamer's voice started the
 * job. A real memory file, real folders and the real gate; the only stand-ins are the data CLI's answer and the mic
 * (the settler the spoken-turn mint calls, handed to the second brain as `hearMic`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { createSecondBrain, type SecondBrain } from './index.js';
import { YES_RULE, yesNeed } from './theYes.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
let answers: string[] = [];
const told: string[] = [];
const events: Array<Record<string, unknown>> = [];
/** The mic: the settler the second brain registered, called as the spoken-turn mint calls it. */
let mic: ((transcript: string) => string | null) | null = null;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
const note = (rel: string) => join(roots().notes, ...rel.split('/'));
const seed = (rel: string, text: string) => { mkdirSync(join(note(rel), '..'), { recursive: true }); writeFileSync(note(rel), text); };
const say = (sentence: string): string | null => mic!(sentence);

const job = async (words: string, answer: string): Promise<void> => {
  answers.push(answer);
  brain.scientist.ask(words);
  await brain.scientist.idle();
};
/**
 * Whatever a sentence set going has landed: the held deletes run behind any job in flight, detached from the mic, and
 * `settled()` is the handle on that apply. Never a sleep: with a sleep, an apply
 * slower than the sleep made "the three are gone" fail on a busy machine, and made "nothing deletes" pass even with a
 * gate that deleted on a no, because the check ran before the apply had its chance. Proven red first: a mutant whose
 * no applies, with every apply forced 300 ms late, passed criterion 4 under the sleep and failed it under this.
 */
const settled = () => brain.settled();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-yes-gate-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  writeFileSync(join(roots().notebook, 'war-dogs.md'), '# War Dogs\n\nA game idea for the stream.\n');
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
  for (const n of ['chess', 'war-dogs', 'tetris']) seed(`mind/games/${n}.md`, `# ${n}\n\nA game note.\n`);
  await brain.rebuild();
});
afterEach(async () => {
  // A yes's apply still in flight lands before the folder goes: `roots()` reads the shared `dir`, so a late apply
  // would otherwise run in the NEXT test's folders (seen red first: a late delete took the next test's chess note).
  await brain.settled();
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  vi.clearAllMocks();
});

const THREE = ['chess', 'war-dogs', 'tetris'].map((n) => `OP {"do":"delete","in":"notes","path":"mind/games/${n}"}`).join('\n') + '\nSAY Deleted the three game notes.';

describe('the rule is stated once', () => {
  it('names what needs the yes and who may grant it, as promise 3 words it', () => {
    expect(YES_RULE).toMatch(/delete of a note/);
    expect(YES_RULE).toMatch(/notebook/);
    expect(YES_RULE).toMatch(/only a sentence spoken or typed by the streamer, the next one after the change was held/);
    expect(YES_RULE).toMatch(/^What needs a yes spoken or typed by the streamer:/);
    expect(YES_RULE).toMatch(/never chat/);
    expect(YES_RULE).toMatch(/Ask before keeping/);
    expect(yesNeed({ do: 'delete', in: 'notes' })).toBe('hold');
    for (const op of ['write', 'append', 'folder', 'move', 'delete']) expect(yesNeed({ do: op, in: 'notebook' }), op).toBe('refuse');
    // A notebook folder's rename or delete keeps its own two confirmations; a change in the notes is done when it runs.
    expect(yesNeed({ do: 'delete-folder', in: 'notebook' })).toBeNull();
    expect(yesNeed({ do: 'write', in: 'notes' })).toBeNull();
  });
});

describe('criterion 2: the Data seat never deletes before the yes', () => {
  it('run 1: a spoken delete of three notes is held, and nothing is gone before the yes', async () => {
    await job('delete the three game notes: chess, war dogs and tetris', THREE);
    for (const n of ['chess', 'war-dogs', 'tetris']) expect(existsSync(note(`mind/games/${n}.md`)), n).toBe(true);
    expect(events.filter((e) => e.evt === 'secondbrain.op' && e.op === 'delete')).toHaveLength(0);
    // The Brain is told it waits for the yes, so it asks "are you sure"; it is never told it was deleted.
    expect(told.at(-1)).toMatch(/waits for the streamer's spoken yes/);
    expect(told.at(-1)).not.toMatch(/done: delete/);
    // The yes: the streamer's own next mic sentence. Then, and only then, the three are gone.
    expect(say('Yes, delete them.')).toMatch(/yes heard/);
    await settled();
    for (const n of ['chess', 'war-dogs', 'tetris']) expect(existsSync(note(`mind/games/${n}.md`)), n).toBe(false);
    expect(events.filter((e) => e.evt === 'secondbrain.op' && e.op === 'delete')).toHaveLength(3);
  });

  it('the yes is the mic only: a chat line, a helper report or the Brain\'s own word never deletes', async () => {
    await job('delete the chess note', 'OP {"do":"delete","in":"notes","path":"mind/games/chess"}\nSAY Deleted.');
    const id = /id ([0-9a-f]{8})/.exec(told.at(-1) ?? '')?.[1];
    expect(id).toBeDefined();
    // The Brain's notes_confirm row with that id is the Brain's word, not the streamer's: it applies nothing.
    expect((await brain.folders.confirmSpoken(`confirm ${id}`)).join(' ')).toMatch(/streamer's own spoken yes/);
    await settled();
    expect(existsSync(note('mind/games/chess.md'))).toBe(true);
    // Only the mic's next sentence settles it.
    expect(say('Yes.')).toMatch(/yes heard/);
    await settled();
    expect(existsSync(note('mind/games/chess.md'))).toBe(false);
  });

  it('a timed pass, a learning pass or a review never deletes a note', async () => {
    for (const j of ['pass', 'weekly', 'session-end', 'learn'] as const) {
      const r = await brain.gate.apply({ do: 'delete', in: 'notes', path: 'mind/games/chess' }, { job: j, ...(j === 'learn' ? { turn: 'mic' as const } : {}) });
      expect(r, j).toMatchObject({ ok: false, why: 'delete_needs_the_yes' });
    }
    expect(existsSync(note('mind/games/chess.md'))).toBe(true);
  });

  it('the streamer\'s own click on Forget is their word: it deletes at once', async () => {
    const r = await brain.gate.forgetLearned('mind/games/chess');
    expect(r).toMatchObject({ ok: true });
    expect(existsSync(note('mind/games/chess.md'))).toBe(false);
  });
});

describe('criterion 3: the Data seat never writes to the notebook unasked', () => {
  it('run 2: a notes job\'s append into the notebook is refused back to the Brain\'s notebook rows, yes or no', async () => {
    await job('add a line to my War Dogs note: play it on Friday', 'OP {"do":"append","in":"notebook","path":"war-dogs","line":"play it on Friday"}\nSAY Added.');
    const text = () => readFileSync(join(roots().notebook, 'war-dogs.md'), 'utf8');
    expect(text()).not.toMatch(/friday/i);
    expect(told.at(-1)).toMatch(/refused: append/);
    expect(told.at(-1)).toMatch(/add_to_note/);
    // A yes afterwards finds nothing held: the write was refused, never parked; the yes is told so.
    expect(say('Yes, add it.')).toMatch(/no change waits for a yes, so nothing was changed/);
    await settled();
    expect(text()).not.toMatch(/friday/i);
  });

  it('every note write into the notebook is refused for every job; a notebook folder change keeps its two confirmations', async () => {
    const ops = [
      { do: 'write', in: 'notebook', path: 'cats', title: 'Cats', body: 'Mochi.' },
      { do: 'append', in: 'notebook', path: 'war-dogs', line: 'x' },
      { do: 'folder', in: 'notebook', path: 'games', title: 'Games' },
      { do: 'move', in: 'notebook', from: 'war-dogs', to: 'games/war-dogs' },
      { do: 'delete', in: 'notebook', path: 'war-dogs' },
    ];
    for (const op of ops) expect(await brain.gate.apply(op, { job: 'asked' }), op.do).toMatchObject({ ok: false, why: 'notebook_by_its_rows' });
    expect(existsSync(join(roots().notebook, 'war-dogs.md'))).toBe(true);
    expect(existsSync(join(roots().notebook, 'cats.md'))).toBe(false);
  });
});

describe('criterion 4: a sentence that is not a yes never confirms', () => {
  it('"I would say maybe add it for like nine PM" drops the held delete; a later yes finds nothing', async () => {
    await job('delete the chess note', 'OP {"do":"delete","in":"notes","path":"mind/games/chess"}\nSAY Deleted.');
    expect(say('I would say maybe add it for like nine PM, ten AM.')).toMatch(/not a yes/);
    await settled();
    expect(existsSync(note('mind/games/chess.md'))).toBe(true);
    expect(say('Yes, delete it.')).toMatch(/no change waits for a yes, so nothing was changed/);
    await settled();
    expect(existsSync(note('mind/games/chess.md'))).toBe(true);
  });

  it('a held delete runs out after its time', async () => {
    await job('delete the chess note', 'OP {"do":"delete","in":"notes","path":"mind/games/chess"}\nSAY Deleted.');
    vi.useFakeTimers({ now: Date.now() + 6 * 60_000, toFake: ['Date'] });
    try { expect(say('Yes, delete it.')).toBeNull(); } finally { vi.useRealTimers(); }
    await settled();
    expect(existsSync(note('mind/games/chess.md'))).toBe(true);
  });
});
