/**
 * Second brain: folder rename and delete behind TWO
 * confirmations, the organising chapter that places things, one day note per local date, and the routes the app's
 * pop-up and Notebook tab use. A real memory file, real folders, the real notebook store, the real brain bus and skill
 * book; the only stand-in is the data CLI's turn.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  DAY_NOTE_KIND, FOLDER_OP_TTL_MS, NOTES_CONFIRM_CALL, NOTES_CONFIRM_ROW, NOTES_JOB_CALL, PILLARS_FILE, type NoteRoot, type PendingFolderOp,
} from '@nakama/contracts/secondBrain';
import { DATA_SEAT, SKILL_BOOK, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import { BrainBus } from '../../brain/bus.js';
import { NotebookStore } from '../notebook/store.js';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { secondBrainRoutes } from '../../server/routes/secondBrain.js';
import { dataScientistBook, chapterText } from './books.js';
import { createSecondBrain, type SecondBrain } from './index.js';
import { dayNotePath, localDate } from './jobs.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let now: number;
let on: boolean;
let notebook: NotebookStore;
let ids: number;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'memories', 'notes'), notebook: join(dir, 'memories', 'notebook') });
let answers: string[] = [];
const prompts: string[] = [];
const reports: Array<{ kind: string; key?: string; text: string }> = [];
let brain: SecondBrain;

const make = (): SecondBrain => createSecondBrain({
  dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db),
  submit: async (prompt) => { prompts.push(prompt); return { ok: true, reply: (answers.shift() ?? 'SAY Nothing to do.').replace(/\s+/g, ' ').trim() }; },
  isOn: () => on, allow: () => true, report: (r) => { reports.push(r); }, now: () => now,
  // The notebook's folder work is the real notebook store's.
  notebookFolders: {
    files: async (p) => { await notebook.rescan(); return notebook.filesIn(p); },
    remove: (p) => notebook.serial(() => notebook.deleteFolder(p)),
    rename: (a, b) => notebook.serial(() => notebook.renameFolder(a, b)),
  },
  pendingId: () => (ids++).toString(16).padStart(8, 'a'),
});
const nb = (rel: string) => join(roots().notebook, ...rel.split('/'));
const notes = (rel: string) => join(roots().notes, ...rel.split('/'));
const put = (abs: string, text = '# x\n') => { mkdirSync(join(abs, '..'), { recursive: true }); writeFileSync(abs, text); };
/** The Brain's yes, as the bus carries it: the row resolved by the real skill book, called from the streamer's voice. */
async function spokenYes(bus: BrainBus, id: string, source: 'streamer-voice' | 'chat' | 'event' | 'data' = 'streamer-voice') {
  const taken = takeSkill(`Done, as you said.\nSKILL ${NOTES_CONFIRM_ROW} ${id}`);
  const resolved = resolveSkill(SKILL_BOOK, { registry: null, seats: bus.calls() }, taken.line!);
  if (!resolved.ok || resolved.act.kind !== 'seat') throw new Error('not a seat call');
  return bus.call(resolved.act.seat, resolved.act.call, { words: resolved.act.words }, source);
}
function dataBus(): BrainBus {
  const bus = new BrainBus();
  const joined = bus.join({ id: DATA_SEAT, source: 'data', calls: {
    [NOTES_JOB_CALL]: ({ words }) => brain.scientist.ask(words),
    [NOTES_CONFIRM_CALL]: ({ words }) => brain.folders.confirmSpoken(words),
  } });
  if (!joined.ok) throw new Error(joined.why);
  return bus;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-second-brain-r2-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  now = new Date(2026, 10, 25, 20, 0, 0).getTime(); on = true; ids = 1;
  answers = []; prompts.length = 0; reports.length = 0;
  put(nb('projects/old-idea/plan.md')); put(nb('projects/old-idea/notes.md')); put(nb('companions/fox.md')); put(nb('about-user.md'));
  notebook = new NotebookStore(roots().notebook);
  await notebook.open();
  brain = make();
  await brain.start();
  await brain.rebuild();
});
afterEach(async () => {
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

const askDelete = async (path = 'projects/old-idea'): Promise<PendingFolderOp> => {
  const r = await brain.folders.request({ in: 'notebook', path, action: 'delete' });
  expect(r).toMatchObject({ ok: true, op: 'delete-folder' });
  return r.pending!;
};

describe('criterion 4 / ruling 11: two confirmations, neither alone enough', () => {
  it('the spoken yes ALONE is refused: the folder stays, and the Brain is told the pop-up is still needed', async () => {
    const op = await askDelete();
    expect(op).toMatchObject({ root: 'notebook', folder: 'projects/old-idea', action: 'delete', fileCount: 2, files: ['projects/old-idea/notes', 'projects/old-idea/plan'], spoken: false, popup: false });
    const lines = await spokenYes(dataBus(), op.id);
    expect(lines?.join(' ')).toMatch(/pop-up/);
    expect(existsSync(nb('projects/old-idea/plan.md'))).toBe(true);
    expect(brain.folders.pending()).toMatchObject([{ id: op.id, spoken: true, popup: false }]);
  });

  it('the pop-up ALONE is refused: the folder stays until the spoken yes', async () => {
    const op = await askDelete();
    const r = await brain.folders.confirmPopup(op.id);
    expect(r).toMatchObject({ ok: true, applied: false, pending: { popup: true, spoken: false } });
    expect(existsSync(nb('projects/old-idea'))).toBe(true);
  });

  it('an expired id is refused, in either half, and the change is dropped', async () => {
    const op = await askDelete();
    now += FOLDER_OP_TTL_MS;
    expect(await brain.folders.confirmPopup(op.id)).toMatchObject({ ok: false, applied: false, why: 'expired' });
    expect((await spokenYes(dataBus(), op.id))?.join(' ')).toMatch(/not confirmed: no folder change is waiting/);
    expect(brain.folders.pending()).toEqual([]);
    expect(existsSync(nb('projects/old-idea'))).toBe(true);
  });

  it('a "yes" from chat is refused: the bus runs the row only from the streamer\'s voice', async () => {
    const op = await askDelete();
    await brain.folders.confirmPopup(op.id);
    const bus = dataBus();
    for (const source of ['chat', 'event', 'data'] as const) expect(await spokenYes(bus, op.id, source)).toBeNull();
    expect(brain.folders.pending()).toMatchObject([{ id: op.id, spoken: false, popup: true }]);
    expect(existsSync(nb('projects/old-idea'))).toBe(true);
  });

  it('both given, in either order: the notebook folder is deleted, the Brain told it is done', async () => {
    const op = await askDelete();
    expect(reports.at(-1)?.text).toContain(`id ${op.id}`); // the Brain heard of it, to ask "are you sure"
    expect((await spokenYes(dataBus(), op.id))?.join(' ')).toMatch(/noted/);
    const r = await brain.folders.confirmPopup(op.id);
    expect(r).toMatchObject({ ok: true, applied: true, result: { ok: true, path: 'notebook/projects/old-idea' } });
    expect(existsSync(nb('projects/old-idea'))).toBe(false);
    expect(existsSync(nb('projects'))).toBe(true); // only the named folder went
    expect(await brain.folders.confirmPopup(op.id)).toMatchObject({ ok: false, why: 'no_such_pending' }); // used once
  });

  it('a second request for the same folder replaces the first; cancel drops it', async () => {
    const first = await askDelete();
    const second = (await brain.folders.request({ in: 'notebook', path: 'projects/old-idea', action: 'rename', to: 'projects/new-idea' })).pending!;
    expect(brain.folders.pending().map((p) => p.id)).toEqual([second.id]);
    expect(await brain.folders.confirmPopup(first.id)).toMatchObject({ why: 'no_such_pending' });
    expect(brain.folders.cancel(second.id)).toBe(true);
    expect(brain.folders.pending()).toEqual([]);
  });

  it('the folder changed after it was asked about: nothing is done', async () => {
    const op = await askDelete();
    put(nb('projects/old-idea/new.md'));
    await brain.folders.confirmPopup(op.id);
    expect(await brain.folders.confirmSpoken(`yes ${op.id}`)).toEqual([expect.stringMatching(/the folder changed/)]);
    expect(existsSync(nb('projects/old-idea/new.md'))).toBe(true);
  });

  it('with the companion off, the app cannot ask: the spoken half needs it', async () => {
    on = false;
    expect(await brain.folders.request({ in: 'notebook', path: 'projects/old-idea', action: 'delete' })).toMatchObject({ ok: false, why: 'needs_the_companion' });
    expect(brain.folders.pending()).toEqual([]);
  });

  it('the companions folder and a folder holding a protected note are refused', async () => {
    expect(await brain.folders.request({ in: 'notebook', path: 'companions', action: 'delete' })).toMatchObject({ ok: false, why: 'protected' });
    put(notes('mind/chess/sicilian.md'), '---\ntitle: S\nprotected: true\n---\n# S\n');
    expect(await brain.folders.request({ in: 'notes', path: 'mind/chess', action: 'delete' })).toMatchObject({ ok: false, why: 'protected' });
  });
});

describe('criterion 4: the data CLI\'s folder operations go through the same gate and the same store', () => {
  it('a notebook folder renamed on both confirmations: its files move with it, the old name is gone', async () => {
    const op = (await brain.folders.request({ in: 'notebook', path: 'projects/old-idea', action: 'rename', to: 'projects/new-idea' })).pending!;
    await brain.folders.confirmSpoken(op.id);
    expect(existsSync(nb('projects/old-idea'))).toBe(true);
    expect((await brain.folders.confirmPopup(op.id)).result).toMatchObject({ ok: true, path: 'notebook/projects/new-idea' });
    expect(existsSync(nb('projects/new-idea/plan.md'))).toBe(true);
    expect(existsSync(nb('projects/old-idea'))).toBe(false);
    expect(await brain.folders.request({ in: 'notebook', path: 'projects/new-idea', action: 'rename', to: 'companions/x' })).toMatchObject({ ok: false, why: 'protected' });
  });

  it('a rename-folder from the Brain\'s job is parked, not applied, then runs on both: the thread and its own page follow', async () => {
    put(notes('mind/chess/chess.md'), '---\ntitle: Chess\nkind: thread\npillar: mind\n---\n# Chess\n');
    put(notes('mind/chess/sicilian.md'), '---\ntitle: The Sicilian\npillar: mind\n---\n# The Sicilian\n');
    await brain.rebuild();
    answers = ['OP {"do":"rename-folder","in":"notes","path":"mind/chess","to":"mind/board-games"} SAY Holding the rename.'];
    brain.scientist.ask('rename the chess folder to board games');
    await brain.scientist.idle();
    const [op] = brain.folders.pending();
    expect(op).toMatchObject({ root: 'notes', folder: 'mind/chess', action: 'rename', to: 'mind/board-games', from: 'data', fileCount: 2 });
    expect(existsSync(notes('mind/chess/sicilian.md'))).toBe(true); // not on arrival
    expect(reports.some((r) => r.text.includes(`waits for two confirmations (id ${op!.id})`))).toBe(true);
    await brain.folders.confirmSpoken(op!.id);
    expect((await brain.folders.confirmPopup(op!.id)).applied).toBe(true);
    expect(existsSync(notes('mind/board-games/sicilian.md'))).toBe(true);
    expect(existsSync(notes('mind/board-games/board-games.md'))).toBe(true);
    expect(brain.index.get('notes', 'mind/board-games/sicilian.md')).toMatchObject({ pillar: 'mind', thread: 'board-games' });
    expect(brain.index.get('notes', 'mind/chess/sicilian.md')).toBeNull();
  });

  it('a pillar renamed and a pillar deleted: Pillars.md follows, the notes carry the new pillar', async () => {
    put(notes('body/games/beat-saber.md'), '---\ntitle: Beat Saber\npillar: body\npillars:\n  body: 0.7\n  mind: 0.3\n---\n# Beat Saber\n');
    await brain.rebuild();
    const ren = (await brain.folders.request({ in: 'notes', path: 'body', action: 'rename', to: 'health' })).pending!;
    await brain.folders.confirmPopup(ren.id); await brain.folders.confirmSpoken(ren.id);
    expect(readFileSync(notes(PILLARS_FILE), 'utf8')).toMatch(/\[\[health\/health\]\]/);
    expect(readFileSync(notes(PILLARS_FILE), 'utf8')).not.toMatch(/\[\[body\//);
    expect(readFileSync(notes('health/games/beat-saber.md'), 'utf8')).toMatch(/pillar: health/);
    expect(brain.index.tree().pillars.map((p) => p.id)).toEqual(['mind', 'health', 'soul']); // the renamed pillar keeps its place
    const del = (await brain.folders.request({ in: 'notes', path: 'health', action: 'delete' })).pending!;
    await brain.folders.confirmPopup(del.id); await brain.folders.confirmSpoken(del.id);
    expect(existsSync(notes('health'))).toBe(false);
    expect(brain.index.tree().pillars.map((p) => p.id)).toEqual(['mind', 'soul']);
  });

  it('a timed pass can never ask for a folder change', async () => {
    const r = await brain.gate.apply({ do: 'delete-folder', in: 'notes', path: 'mind' }, { job: 'pass' });
    expect(r).toMatchObject({ ok: false, why: 'folder_needs_the_user' });
    expect(brain.folders.pending()).toEqual([]);
  });
});

describe('criterion 3: days consolidate into ONE note per local date', () => {
  it('two streams on one day fold into one day note that links back to both', async () => {
    const day = dayNotePath(['mind', 'body', 'soul'], new Date(now));
    expect(day).toBe(`soul/days/${localDate(new Date(now))}.md`);
    const write = (session: string, body: string) => `OP {"do":"write","in":"notes","path":"${day!.slice(0, -3)}","title":"The day","kind":"day","body":"${body}","session":"${session}"} SAY Folded.`;
    const said = (session: string, startedAt: number, id: string, text: string) => {
      db.startSession({ id: session, startedAt, source: 'streamerbot', platforms: ['twitch'] } as never);
      db.chat({ id, ts: startedAt, platform: 'twitch', userId: 'u-sam', username: 'sam', displayName: 'sam', message: text } as never, session);
    };
    said('s-1', now - 3 * 3600_000, 'c1', 'good luck with the chess');
    answers = [write('s-1', 'Morning stream: chess.')];
    brain.scientist.sessionEnded('s-1', now - 3 * 3600_000);
    await brain.scientist.idle();
    // The second session's prompt names the same day note and shows what it holds.
    said('s-2', now, 'c2', 'raid incoming');
    answers = [write('s-2', 'Morning stream: chess.\\nEvening stream: a raid.')];
    brain.scientist.sessionEnded('s-2', now);
    await brain.scientist.idle();
    expect(prompts.at(-1)).toContain(`ONE day note, at ${day!.slice(0, -3)}`);
    expect(prompts.at(-1)).toContain('Morning stream: chess.');
    const text = readFileSync(notes(day!), 'utf8');
    expect(text).toMatch(new RegExp(`kind: ${DAY_NOTE_KIND}`));
    expect(text).toMatch(/sessions:\n\s+- s-1\n\s+- s-2/);
    expect(text).toContain('Evening stream: a raid.');
    expect(brain.index.query({ q: 'pillar', pillar: 'soul', thread: 'days' })).toHaveLength(1);
  });

  it('a session-end job that writes a day note anywhere else is refused', async () => {
    const r = await brain.gate.apply({ do: 'write', in: 'notes', path: 'soul/sessions/stream-1', title: 'A stream', kind: 'day', body: 'x' },
      { job: 'session-end', dayNote: 'soul/days/2026-11-25.md' });
    expect(r).toMatchObject({ ok: false, why: 'not_the_day_note' });
  });
});

describe('criterion 2: the organising chapter teaches the Data Scientist to place things', () => {
  it('chatters and people under soul; games under mind or body with weights; the Brain never files', () => {
    const text = chapterText(dataScientistBook().find((c) => c.id === 'organising')!);
    expect(text).toMatch(/People go under soul/);
    expect(text).toMatch(/soul\/people/);
    expect(text).toMatch(/Games are your call, mind or body/);
    expect(text).toMatch(/\{"mind": 0\.7, "body": 0\.3\}/);
    expect(text).toMatch(/the Brain only hands you jobs/);
    // The day note's consolidation is a page of the tidy skill now (A4).
    expect(chapterText(dataScientistBook().find((c) => c.id === 'tidying')!)).toMatch(/ONE day note/);
    expect(chapterText(dataScientistBook().find((c) => c.id === 'jobs')!)).toMatch(/rename-folder[\s\S]*delete-folder[\s\S]*confirms TWICE/);
  });
});

describe('the routes the pop-up and the Notebook tab use', () => {
  let app: FastifyInstance;
  const UI = { 'x-nakama-ui': '1', 'content-type': 'application/json' };
  beforeEach(async () => { app = Fastify(); await secondBrainRoutes(app, brain); await app.ready(); });
  afterEach(async () => { await app.close(); });

  it('asks, lists, confirms (popup half only) and cancels; the companion off is a 409 that says why', async () => {
    const asked = await app.inject({ method: 'POST', url: '/api/second-brain/folder', headers: UI, payload: JSON.stringify({ in: 'notebook', path: 'projects/old-idea', action: 'delete' }) });
    expect(asked.statusCode).toBe(200);
    const id = asked.json().pending.id as string;
    expect((await app.inject({ method: 'GET', url: '/api/second-brain/pending' })).json().pending).toHaveLength(1);
    const yes = await app.inject({ method: 'POST', url: `/api/second-brain/pending/${id}/confirm`, headers: UI, payload: '{}' });
    expect(yes.json()).toMatchObject({ ok: true, applied: false });
    expect(existsSync(nb('projects/old-idea'))).toBe(true);
    expect((await app.inject({ method: 'POST', url: `/api/second-brain/pending/${id}/cancel`, headers: UI, payload: '{}' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/second-brain/pending/${id}/confirm`, headers: UI, payload: '{}' })).statusCode).toBe(404);
    // Without the panel's header nothing is asked or confirmed.
    expect((await app.inject({ method: 'POST', url: '/api/second-brain/folder', headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode).toBe(403);
    on = false;
    const off = await app.inject({ method: 'POST', url: '/api/second-brain/folder', headers: UI, payload: JSON.stringify({ in: 'notebook', path: 'projects/old-idea', action: 'delete' }) });
    expect(off.statusCode).toBe(409);
    expect(off.json()).toMatchObject({ why: 'needs_the_companion' });
  });

  it('reads one note for the Notes tab, its header left out; a pillar page sits under its pillar (decision h)', async () => {
    const read = await app.inject({ method: 'GET', url: '/api/second-brain/note?path=mind/mind' });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ note: { path: 'mind/mind.md', pillar: 'mind', kind: 'pillar' } });
    expect(read.json().body).toMatch(/^# Mind/);
    expect((await app.inject({ method: 'GET', url: '/api/second-brain/note?path=../x' })).statusCode).toBe(404);
  });
});
