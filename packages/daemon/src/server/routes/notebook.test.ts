/** The Notebook page's routes (§ D6, § D9 "Owner routes"). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installLocalControlGuard } from '../localControl.js';
import { createNotebook, type Notebook } from '../../memory/notebook/index.js';
import { notebookRoutes } from './notebook.js';

const log = { info: () => undefined, warn: () => undefined };
const HOST = '127.0.0.1:4000';
const UI = { host: HOST, 'x-nakama-ui': '1', 'content-type': 'application/json' };
let base: string;
let nb: Notebook;
let app: FastifyInstance;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'nakama-nbroutes-'));
  nb = createNotebook({ dataDir: () => base, log });
  await nb.open();
  app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 4000, panelPort: 1421 });
  await notebookRoutes(app, nb);
  await app.ready();
});
afterEach(async () => { await app.close(); await nb.dispose(); await rm(base, { recursive: true, force: true }); });

const put = (path: string, text: string, headers: Record<string, string> = UI) =>
  app.inject({ method: 'PUT', url: '/api/notebook/file', headers, payload: JSON.stringify({ path, text }) });
const exists = (rel: string) => stat(join(base, 'notebook', rel)).then(() => true, () => false);

describe('reads', () => {
  it('the tree holds only the user\'s own notes (the About pages live in the second brain since the Second brain tab), the switch and no active file', async () => {
    const body = (await app.inject({ url: '/api/notebook', headers: { host: HOST } })).json();
    expect(body.files.map((f: { path: string }) => f.path).sort()).toEqual([]);
    expect(body).toMatchObject({ active: null, askBeforeKeeping: true });
  });
  it('one file by its listed path; a bad name is 400, an unlisted one 404', async () => {
    await put('games/zelda', 'likes the water temple');
    const r = await app.inject({ url: '/api/notebook/file?path=games%2Fzelda', headers: { host: HOST } });
    expect(r.json()).toMatchObject({ path: 'games/zelda', ext: 'md', text: 'likes the water temple' });
    expect((await app.inject({ url: '/api/notebook/file?path=..%2Fsettings', headers: { host: HOST } })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/notebook/file?path=games%2Fmario', headers: { host: HOST } })).statusCode).toBe(404);
  });
});

describe('writes need the panel header and a JSON body', () => {
  it('a PUT without x-nakama-ui is 403 and writes nothing', async () => {
    expect((await put('a', 'x', { host: HOST, 'content-type': 'application/json' })).statusCode).toBe(403);
    expect(await exists('a.md')).toBe(false);
  });
  it('a PUT as a plain form is refused', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/notebook/file', headers: { host: HOST, 'x-nakama-ui': '1', 'content-type': 'text/plain' }, payload: 'path=a' });
    expect([403, 415]).toContain(r.statusCode);
    expect(await exists('a.md')).toBe(false);
  });
  it('a write from a foreign Origin is 403', async () => {
    expect((await put('a', 'x', { ...UI, origin: 'https://evil.example' })).statusCode).toBe(403);
  });
  it('a PUT with the header creates the file as the owner', async () => {
    expect((await put('games/zelda', 'likes the water temple')).statusCode).toBe(200);
    expect(await readFile(join(base, 'notebook', 'games', 'zelda.md'), 'utf8')).toContain('likes the water temple');
  });
  it('a PUT over 24 KB is refused as full', async () => {
    const r = await put('big', 'x'.repeat(24 * 1024 + 1));
    expect(r.statusCode).toBe(413);
  });
  it('a PUT with a bad name is 400', async () => {
    expect((await put('../x', 'x')).statusCode).toBe(400);
  });
});

describe('deletes', () => {
  const del = (what: 'file' | 'folder', path: string) => app.inject({ method: 'DELETE', url: `/api/notebook/${what}`, headers: UI, payload: JSON.stringify({ path }) });
  it('a DELETE whose path is not in the listing is 404', async () => {
    expect((await del('file', 'nobody')).statusCode).toBe(404);
  });
  it('a file delete is real', async () => {
    await put('a', 'x');
    expect((await del('file', 'a')).json()).toEqual({ deleted: 'a' });
    expect(await exists('a.md')).toBe(false);
  });
  // Ruling: the one-click folder delete is closed; the folder stays.
  it('a folder delete in one click is refused: it goes through the two confirmations', async () => {
    await put('games/zelda', 'x');
    await put('games/mario', 'x');
    const res = await del('folder', 'games');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'two_confirmations' });
    expect(await exists('games')).toBe(true);
  });
});

describe('the active file and the switch', () => {
  it('sets and clears the active file; an unlisted one is 404', async () => {
    await put('projects/chat game', 'rules');
    const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/notebook/active', headers: UI, payload: JSON.stringify(payload) });
    expect((await post({ path: 'projects/chat game' })).json()).toEqual({ active: 'projects/chat game' });
    expect((await post({ path: 'nobody' })).statusCode).toBe(404);
    expect((await post({ path: null })).json()).toEqual({ active: null });
  });
  it('turns ask before keeping off and on', async () => {
    const post = (on: unknown) => app.inject({ method: 'POST', url: '/api/notebook/ask', headers: UI, payload: JSON.stringify({ on }) });
    expect((await post(false)).json()).toEqual({ askBeforeKeeping: false });
    expect(nb.owner.askBeforeKeeping()).toBe(false);
    expect((await post('yes')).statusCode).toBe(400);
  });
});

it('reveal opens the notebook root and reads no path from the request', async () => {
  const opened: string[][] = [];
  const a = Fastify();
  await notebookRoutes(a, nb, { opener: (cmd, args) => { opened.push([cmd, ...args]); } });
  const r = await a.inject({ method: 'POST', url: '/api/notebook/reveal', headers: UI, payload: JSON.stringify({ path: 'C:/Windows' }) });
  expect(r.statusCode).toBe(200);
  expect(opened).toHaveLength(1);
  expect(opened[0]!.slice(1)).toEqual([join(base, 'notebook')]);
  expect((await a.inject({ method: 'POST', url: '/api/notebook/reveal', headers: { host: HOST } })).statusCode).toBe(403);
  await a.close();
});

it('no route takes or mints a spoken turn', () => {
  const src = readFileSync(fileURLToPath(new URL('./notebook.ts', import.meta.url)), 'utf8');
  expect(src).not.toMatch(/mintSpokenTurn|SpokenTurn/);
});
