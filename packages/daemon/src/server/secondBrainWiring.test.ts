/**
 * The second brain's routes through the real server guard (Nakama Mistakes: a new route
 * lands with a wiring test). The reads answer the app; each write needs the panel's header; the reset, the only
 * thing that deletes protected data, is refused without its typed words and while a companion is On.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESET_CONFIRM, type NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../memory/record/reader.js';
import { MemoryDb } from '../memory/record/store.js';
import { createSecondBrain, type SecondBrain } from '../memory/secondBrain/index.js';
import { installLocalControlGuard } from './localControl.js';
import { secondBrainRoutes } from './routes/secondBrain.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../core/logger.js', () => ({ logger: log }));

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const HOST = '127.0.0.1:3737';
const ORIGIN = 'http://tauri.localhost';
const PANEL = { host: HOST, origin: ORIGIN, 'content-type': 'application/json', 'x-nakama-ui': '1' };

let dir: string;
let db: MemoryDb;
let on: boolean;
let brain: SecondBrain;
let app: FastifyInstance;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'memories', 'notes'), notebook: join(dir, 'memories', 'notebook') });

beforeEach(async () => {
  app = undefined as unknown as FastifyInstance; brain = undefined as unknown as SecondBrain; db = undefined as unknown as MemoryDb;
  dir = mkdtempSync(join(tmpdir(), 'nakama-second-brain-routes-'));
  mkdirSync(roots().notes, { recursive: true });
  mkdirSync(roots().notebook, { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  on = false;
  brain = createSecondBrain({ dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db), submit: async () => ({ ok: true, reply: '' }), isOn: () => on });
  await brain.start();
  writeFileSync(join(roots().notes, 'mind', 'chess.md'), '# Chess\n\nThe Sicilian came up on stream.\n');
  await brain.rebuild();
  app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  await secondBrainRoutes(app, brain);
  await app.ready();
});
// Each step is guarded: a setup that did not finish (the hook's ceiling, on a busy
// machine) leaves no app or brain, and a crash here ("reading 'close'") would hide the setup's own failure.
afterEach(async () => {
  await app?.close();
  brain?.stop();
  try { db?.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('the server is given the second brain and mounts its routes before the overlay catch-all', () => {
  const index = src('../index.ts'), http = src('./http.ts');
  expect(index).toMatch(/\n    secondBrain,\n/);
  expect(index).toContain('const secondBrain = createSecondBrain({');
  expect(index).toContain('[NOTES_JOB_CALL]: ({ words, request }) => secondBrain.scientist.ask(words, request?.id),');
  expect(index).toContain('[NOTES_LEARN_CALL]: ({ request }) => secondBrain.scientist.learnSpoken(request?.id),'); // the learning loop's spoken start
  // F3: the turns that may grow an About note go to the data seat's voice session, its own CLI of the data brain role.
  expect(index).toContain('submitVoice: dataVoiceSubmit(cliPool),'); // N1: every voice turn waits for a cold CLI's ready prompt
  expect(index).toContain("cliPool.registerRole({ role: DATA_VOICE_ROLE, brain: 'data',");
  expect(index).toContain("if (event.type === 'stream.session.stopped') secondBrain.scientist.sessionEnded(event.session.id, event.session.startedAt);");
  expect(index).toMatch(/brainFolders = \(\) => \(\{ notes: brainNotesRoot\(\), readOnly: true,/); // the Brain holds no write tool
  const mounted = http.indexOf('if (opts.secondBrain) await secondBrainRoutes(app, opts.secondBrain);');
  expect(mounted).toBeGreaterThan(-1);
  expect(mounted).toBeLessThan(http.indexOf('await overlayRoutes(app'));
});

it('the app reads the status, the tree and the notes: the three default pillars are there to see', async () => {
  const status = await app.inject({ url: '/api/second-brain/status', headers: { host: HOST, origin: ORIGIN } });
  expect(status.statusCode).toBe(200);
  expect(status.headers['access-control-allow-origin']).toBe(ORIGIN);
  expect(status.json()).toMatchObject({ v: 1, index: true, fts: true, notes: 7, jobs: { waiting: 0, running: null } }); // with General's two About notes (the second brain)
  expect(status.json().pillars).toEqual([
    { id: 'mind', title: 'Mind', isDefault: true, notes: 2 }, { id: 'body', title: 'Body', isDefault: true, notes: 1 }, { id: 'soul', title: 'Soul', isDefault: true, notes: 1 },
  ]);
  const tree = await app.inject({ url: '/api/second-brain/tree', headers: { host: HOST } });
  expect(tree.json().pillars.map((p: { id: string }) => p.id)).toEqual(['mind', 'body', 'soul']);
  const found = await app.inject({ url: '/api/second-brain/notes?q=sicilian', headers: { host: HOST } });
  expect(found.json().notes.map((n: { path: string }) => n.path)).toEqual(['mind/chess.md']);
  const mind = await app.inject({ url: '/api/second-brain/notes?pillar=mind', headers: { host: HOST } });
  expect(mind.json().notes).toHaveLength(2);
});

it('a write needs the panel\'s header and a JSON body; another site is refused before the route', async () => {
  for (const url of ['/api/second-brain/rebuild', '/api/second-brain/reset']) {
    expect((await app.inject({ method: 'POST', url, headers: { host: HOST, 'content-type': 'application/json' }, payload: '{}' })).statusCode, url).toBe(403);
    expect((await app.inject({ method: 'POST', url, headers: { host: HOST, 'x-nakama-ui': '1', 'content-type': 'text/plain' }, payload: '{}' })).statusCode, url).toBe(403);
    expect((await app.inject({ method: 'POST', url, headers: { ...PANEL, origin: 'http://evil.test' }, payload: JSON.stringify({ scope: 'all', confirm: RESET_CONFIRM }) })).statusCode, url).toBe(403);
  }
  const preflight = await app.inject({ method: 'OPTIONS', url: '/api/second-brain/reset', headers: { host: HOST, origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-nakama-ui' } });
  expect(preflight.statusCode).toBe(204); // the header the write carries is one the app may already send: no new header
  expect(existsSync(join(roots().notes, 'mind', 'chess.md'))).toBe(true);
  const rebuilt = await app.inject({ method: 'POST', url: '/api/second-brain/rebuild', headers: PANEL, payload: '{}' });
  expect(rebuilt.json()).toMatchObject({ files: 7, unchanged: 7, removed: 0 });
});

it('the reset is the only delete: refused without the typed words, refused while a companion is On, then it wipes', async () => {
  db.chat({ id: 'c1', ts: 1000, platform: 'twitch', userId: 'u1', username: 'viewer', displayName: 'Viewer', message: 'hello' } as never, null);
  const reset = (payload: unknown) => app.inject({ method: 'POST', url: '/api/second-brain/reset', headers: PANEL, payload: JSON.stringify(payload) });
  expect((await reset({ scope: 'all' })).json()).toMatchObject({ error: 'reset_not_confirmed' });
  expect((await reset({ scope: 'all', confirm: 'yes' })).statusCode).toBe(400);
  expect((await reset({ scope: 'nothing' })).json()).toMatchObject({ error: 'reset_bad_scope' });
  on = true;
  const busy = await reset({ scope: 'all', confirm: RESET_CONFIRM });
  expect(busy.statusCode).toBe(409);
  expect(busy.json()).toMatchObject({ error: 'reset_busy' });
  expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(1);
  expect(existsSync(join(roots().notes, 'mind', 'chess.md'))).toBe(true);
  on = false;
  const done = await reset({ scope: 'all', confirm: RESET_CONFIRM });
  expect(done.statusCode).toBe(200);
  expect(done.json()).toMatchObject({ scope: 'all', pillars: 3, notesRemoved: 7, removedFromNotebook: 0 });
  expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')!.n).toBe(0);
  expect(db.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM viewers')!.n).toBe(0);
  expect(existsSync(join(roots().notes, 'mind', 'chess.md'))).toBe(false);
  expect((await app.inject({ url: '/api/second-brain/status', headers: { host: HOST } })).json()).toMatchObject({ notes: 6, pillars: [{ id: 'mind' }, { id: 'body' }, { id: 'soul' }] }); // the About notes come back as fresh seeds
});
