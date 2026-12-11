/** The knowledge routes (the Nakama Knowledge Root contract; review 7d): the status, a path change whose mode is an
 *  enum and which never deletes the old root, and Reveal, which takes no path and opens the re-validated root with an
 *  argv array and no shell. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import Fastify, { type FastifyInstance } from 'fastify';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledgeRoutes, REVEAL_COMMAND } from './knowledge.js';
import { KnowledgeRoot } from '../../memory/knowledge/open.js';
import { writeMarker, type RootContext } from '../../memory/knowledge/root.js';
import type { KnowledgeSetting } from '../../settings/types.js';

let app: FastifyInstance;
let base: string, root: string;
/** Where a Nakama folder keeps its notes (memory/knowledge/layout.ts). */
const notesOf = (r: string) => join(r, 'memories', 'notes');
const exists = (p: string) => stat(p).then(() => true, () => false);
beforeEach(async () => {
  base = realpathSync.native(await mkdtemp(join(tmpdir(), 'nakama-kroutes-')));
  root = join(base, 'root');
  await mkdir(join(notesOf(root), 'log'), { recursive: true });
  await writeMarker(root);
  await writeFile(join(notesOf(root), 'log', '2026-11-04.md'), 'x');
});
afterEach(async () => { await app?.close(); await rm(base, { recursive: true, force: true }); });

async function setup(over: { opener?: ReturnType<typeof vi.fn> } = {}) {
  const ctx: RootContext = { platform: process.platform, env: {}, homedir: join(base, 'home'), installDir: join(base, 'install'), dataDir: join(base, 'data'), documentsDir: async () => join(base, 'Docs'), driveKind: async () => 'fixed' };
  const holder = new KnowledgeRoot({ root, configured: null, isDefault: true, valid: true, flags: [], fallback: false }, ctx);
  let saved: KnowledgeSetting | undefined = { root: null, migratedAt: '2026-11-04T00:00:00.000Z' };
  const settings = { get: () => ({ knowledge: saved }) as never, setKnowledge: vi.fn(async (k: KnowledgeSetting) => { saved = k; return {} as never; }) };
  const memory = { exclusive: vi.fn(async <T,>(op: () => Promise<T>) => op()), reopen: vi.fn(async () => undefined) };
  const opener = over.opener ?? vi.fn();
  app = Fastify();
  await knowledgeRoutes(app, { holder, settings: settings as never, memory: memory as never, opener });
  await app.ready();
  return { holder, settings, memory, opener, saved: () => saved };
}

it('GET answers the root, the status and its note count and size', async () => {
  await setup();
  const res = await app.inject({ url: '/api/knowledge' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ root, isDefault: true, valid: true, fallback: false, notes: 1 });
  expect(res.json().bytes).toBeGreaterThan(0);
});

it('the count is the notes and the companion\'s notebook, never the generated index', async () => {
  await setup();
  await mkdir(join(root, 'memories', 'notebook', 'games'), { recursive: true });
  await writeFile(join(root, 'memories', 'notebook', 'games', 'zelda.md'), 'x');
  await writeFile(join(notesOf(root), 'Index.md'), '# Memories');
  expect((await app.inject({ url: '/api/knowledge' })).json()).toMatchObject({ notes: 2 });
});

// A folder from before the layout, chosen as the new place, is put into memories/ first.
it('a chosen folder from before the layout is settled into memories/ before the session switches to it', async () => {
  const w = await setup();
  const next = join(base, 'older');
  await mkdir(join(next, 'people'), { recursive: true });
  await writeFile(join(next, 'people', 'sam.md'), 'sam');
  await mkdir(join(next, 'notebook'));
  await writeFile(join(next, 'notebook', 'about-user.md'), 'likes tea');
  await writeMarker(next); // a Nakama folder an earlier build made
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/root', payload: { path: next, mode: 'fresh' } });
  expect(res.statusCode).toBe(200);
  expect(await exists(join(w.holder.notes(), 'people', 'sam.md'))).toBe(true);
  expect(await exists(join(w.holder.notebook(), 'about-user.md'))).toBe(true);
  expect(await exists(join(next, 'people'))).toBe(false);
  expect(w.holder.notes()).toBe(notesOf(next));
});

it('mode is an enum: anything else is a 400, and nothing moves', async () => {
  const w = await setup();
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/root', payload: { path: join(base, 'new'), mode: 'delete' } });
  expect(res.statusCode).toBe(400);
  expect(w.settings.setKnowledge).not.toHaveBeenCalled();
});

it('a refused folder is a 400 with its reason and the folder to offer instead; nothing is written', async () => {
  const w = await setup();
  const busy = join(base, 'busy');
  await mkdir(busy);
  await writeFile(join(busy, 'mine.docx'), 'x');
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/root', payload: { path: busy, mode: 'copy' } });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toMatchObject({ code: 'not_empty', suggest: join(busy, 'Nakama') });
  expect(await readdir(busy)).toEqual(['mine.docx']);
  expect(w.settings.setKnowledge).not.toHaveBeenCalled();
});

it('move copies under held writes, leaves MOVED.md, switches the session and reopens the store; the old root stays', async () => {
  const w = await setup();
  const next = join(base, 'next');
  await mkdir(next);
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/root', payload: { path: next, mode: 'move' } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ ok: true, mode: 'move', copied: 1 });
  expect(w.memory.exclusive).toHaveBeenCalledTimes(1);
  expect(w.memory.reopen).toHaveBeenCalledTimes(1);
  expect(w.holder.root()).toContain('next');
  expect(w.saved()).toEqual({ root: next, migratedAt: '2026-11-04T00:00:00.000Z' });
  expect(await exists(join(notesOf(next), 'log', '2026-11-04.md'))).toBe(true);
  expect(await exists(join(notesOf(root), 'log', '2026-11-04.md'))).toBe(true);
  expect(await exists(join(root, 'MOVED.md'))).toBe(true);
  expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ mode: 'move', from: root, copied: 1 }), 'knowledge root changed');
});

it('F-SEC-7d: Reveal takes NO path from the request and opens the re-validated root with an argv array, no shell', async () => {
  const w = await setup();
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/reveal', payload: { path: 'C:\\Windows\\System32' } });
  expect(res.statusCode).toBe(200);
  expect(w.opener).toHaveBeenCalledTimes(1);
  const [command, args] = w.opener.mock.calls[0]!;
  expect(command).toBe(REVEAL_COMMAND[process.platform] ?? REVEAL_COMMAND.linux);
  expect(Array.isArray(args)).toBe(true);
  expect(args).toHaveLength(1);
  expect(args[0]).not.toContain('System32');
});

it('F-SEC-7d: a root that no longer validates is not opened', async () => {
  const w = await setup();
  await rm(root, { recursive: true, force: true });
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/reveal' });
  expect(res.statusCode).toBe(409);
  expect(w.opener).not.toHaveBeenCalled();
});
