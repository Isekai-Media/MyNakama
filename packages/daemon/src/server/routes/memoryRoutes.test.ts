/** The Memories page's surface: the tree, one note, search, the map, and the customer's two writes
 *  (fix a category, delete a note). Nothing else writes from here. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryRoutes } from './memory.js';
import { MemoryStore } from '../../memory/store.js';
import { MemoryIndex } from '../../memory/search.js';

let dir: string, app: FastifyInstance;
const at = new Date('2026-10-16T09:00:00.000Z');
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-memory-routes-'));
  const index = new MemoryIndex();
  const store = new MemoryStore(dir, index);
  await store.open();
  await store.create({ section: 'people', subject: 'Sam', body: 'Loves the summit level.', at });
  await store.create({ section: 'games', subject: 'Celeste', at });
  app = Fastify();
  await memoryRoutes(app, { store, index });
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

it('lists the notes as a tree source (path, title, updated)', async () => {
  const body = (await app.inject('/api/memory/tree')).json();
  expect(body.notes.map((n: { path: string }) => n.path)).toEqual(['games/celeste.md', 'people/sam.md']);
  expect(body.notes[1].title).toBe('Sam');
});

it('reads one note', async () => {
  const body = (await app.inject('/api/memory/note?path=people%2Fsam.md')).json();
  expect(body.title).toBe('Sam');
  expect(body.body).toContain('summit');
});

it('refuses a path outside memory, and a note that is not there', async () => {
  expect((await app.inject('/api/memory/note?path=..%2Fsettings.json')).statusCode).toBe(400);
  expect((await app.inject('/api/memory/note?path=people%2Fnobody.md')).statusCode).toBe(404);
});

it('searches', async () => {
  const body = (await app.inject('/api/memory/search?q=summit')).json();
  expect(body.hits.map((h: { path: string }) => h.path)).toEqual(['people/sam.md']);
});

it('only the two writes the customer makes exist: no create, no edit of the text', async () => {
  expect((await app.inject({ method: 'POST', url: '/api/memory/note?path=people%2Fsam.md' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'PUT', url: '/api/memory/note?path=people%2Fsam.md' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/memory/tree' })).statusCode).toBe(404);
});

it('the map: a node per note, with the edges between them', async () => {
  const body = (await app.inject('/api/memory/graph')).json();
  expect(body.nodes.map((n: { path: string }) => n.path)).toEqual(['games/celeste.md', 'people/sam.md']);
  expect(body.nodes[1]).toMatchObject({ category: 'people', firstLine: 'Loves the summit level.' });
  expect(Array.isArray(body.edges)).toBe(true);
});

it('the customer fixes a category: their choice is kept on the note', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/memory/note/category', payload: { path: 'games/celeste.md', category: 'health' } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ path: 'games/celeste.md', category: 'health' });
  expect((await app.inject('/api/memory/tree')).json().notes[0].category).toBe('health');
  expect((await app.inject({ method: 'PUT', url: '/api/memory/note/category', payload: { path: 'games/celeste.md', category: 'snacks' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/memory/note/category', payload: { path: 'games/none.md', category: 'games' } })).statusCode).toBe(404);
  expect((await app.inject({ method: 'PUT', url: '/api/memory/note/category', payload: { path: '../x.md', category: 'games' } })).statusCode).toBe(400);
});

it('the customer deletes a note: the file is gone, and the search forgets it', async () => {
  const res = await app.inject({ method: 'DELETE', url: '/api/memory/note?path=people%2Fsam.md' });
  expect(res.statusCode).toBe(200);
  expect((await app.inject('/api/memory/tree')).json().notes.map((n: { path: string }) => n.path)).toEqual(['games/celeste.md']);
  expect((await app.inject('/api/memory/search?q=summit')).json().hits).toEqual([]);
  expect((await app.inject({ method: 'DELETE', url: '/api/memory/note?path=people%2Fsam.md' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'DELETE', url: '/api/memory/note?path=index.md' })).statusCode).toBe(400);
});
