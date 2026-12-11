/**
 * Notes the companion writes in its notebook are tagged as they are written, so the whole Nakama system stays in
 * sync and organized. The chain, end to end: the notebook skill teaches a header and folders; a note written that way in the
 * companion's notebook is listed with the streamer's notes, in the list its kind or its folder names, with no restart;
 * and the notes store never writes in the notebook.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from './store.js';
import { MemoryIndex } from './search.js';
import { NOTE_KINDS, categoryOf, categoryOfKind } from './categorize.js';
import { memoryRoutes } from '../server/routes/memory.js';
import { NOTE_KIND_GUIDE, noteTemplatePage, skillChapters, skillMarkdown } from '../brain/spellbookSkills.js';
import { SPELL_SURFACE, buildSpellbook } from '../brain/spellbook.js';
import { notebookRootOf, notesRootOf } from './knowledge/layout.js';

let folder: string, notes: string, notebook: string;
let store: MemoryStore, index: MemoryIndex;
const write = async (base: string, rel: string, text: string) => { await mkdir(join(base, rel, '..'), { recursive: true }); await writeFile(join(base, rel), text); };
const header = (h: Record<string, string>, body: string) => `---\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n${body}\n`;
const listed = () => Object.fromEntries(store.list().map((n) => [n.path, n.category]));

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nakama-nbnotes-'));
  notes = notesRootOf(folder); notebook = notebookRootOf(folder);
  await mkdir(notes, { recursive: true });
  index = new MemoryIndex();
  store = new MemoryStore(folder, index, { root: () => notes, shown: { prefix: 'notebook', root: () => notebook } });
});
afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

describe('a note names its kind', () => {
  it('each kind the skill teaches files into the list it names, said as one thing or as the list', () => {
    const lists = { People: 'people', Games: 'games', Topics: 'topics', Health: 'health', Work: 'work', Days: 'log' } as const;
    for (const k of NOTE_KIND_GUIDE) {
      expect(categoryOfKind(k.kind), k.kind).toBe(lists[k.list as keyof typeof lists]);
      expect(categoryOfKind(k.folder), k.folder).toBe(lists[k.list as keyof typeof lists]); // the folder says the same
    }
    expect(categoryOfKind(' Person ')).toBe('people');
    expect(categoryOfKind('dragon')).toBeNull();
    expect(categoryOfKind(7)).toBeNull();
    expect(Object.values(NOTE_KINDS).every((c) => ['people', 'games', 'topics', 'health', 'work', 'log'].includes(c))).toBe(true);
  });

  it('the kind beats the folder and the keywords; the customer\'s own category beats the kind', () => {
    const note = { title: 'Sam', tags: [], body: 'played a game with a boss' };
    expect(categoryOf({ ...note, path: 'sam.md', kind: 'person' })).toBe('people');
    expect(categoryOf({ ...note, path: 'games/sam.md', kind: 'person' })).toBe('people');
    expect(categoryOf({ ...note, path: 'sam.md', kind: 'person', category: 'work' })).toBe('work');
    expect(categoryOf({ ...note, path: 'days/2026-11-23.md' })).toBe('log');
    expect(categoryOf({ ...note, path: 'sam.md', kind: 'nonsense' })).toBe('games'); // an unknown kind decides nothing
  });
});

describe('the notebook is listed with the notes', () => {
  it('a note in the notebook is filed by its kind, else by its folder, under notebook/…, beside the streamer\'s notes', async () => {
    await write(notes, 'people/kit.md', header({ title: 'Kit' }, 'A friend.'));
    await write(notebook, 'people/sam.md', header({ title: 'Sam', kind: 'person', tags: '[twitch, moderator]' }, 'Mods on Fridays.'));
    await write(notebook, 'hollow-knight.md', header({ title: 'Hollow Knight', kind: 'game' }, 'Stuck in the city.'));
    await write(notebook, 'days/2026-11-23.md', 'Talked about the new keyboard.');
    await write(notebook, 'health/sleep.md', 'Six hours.');
    await write(notebook, 'about-user.md', 'Likes tea.');
    await write(notebook, '.state.json', '{}');
    await store.open();
    expect(listed()).toEqual({
      'people/kit.md': 'people',
      'notebook/people/sam.md': 'people',
      'notebook/hollow-knight.md': 'games',
      'notebook/days/2026-11-23.md': 'log',
      'notebook/health/sleep.md': 'health',
      'notebook/about-user.md': 'topics',
    });
    expect(store.list().find((n) => n.path === 'notebook/people/sam.md')).toMatchObject({ title: 'Sam', tags: ['twitch', 'moderator'], firstLine: 'Mods on Fridays.' });
    expect((await store.read('notebook/people/sam.md')).body).toContain('Mods on Fridays.');
    expect(index.search('fridays', 5).map((h) => h.path)).toEqual(['notebook/people/sam.md']);
    // The notes folder's own index links only its own notes.
    const indexNote = await readFile(join(notes, 'Index.md'), 'utf8');
    expect(indexNote).toContain('[[people/kit]]');
    expect(indexNote).not.toContain('notebook/');
  });

  it('what the companion writes later is in its list the next time the page asks, and what it removed is gone', async () => {
    await write(notebook, 'games/zelda.md', 'Water temple.');
    await store.open();
    const app = Fastify();
    await memoryRoutes(app, { store, index });
    const tree = async () => Object.fromEntries(((await app.inject('/api/memory/tree')).json().notes as Array<{ path: string; category: string }>).map((n) => [n.path, n.category]));
    expect(await tree()).toEqual({ 'notebook/games/zelda.md': 'games' });
    await write(notebook, 'people/ada.md', header({ title: 'Ada', kind: 'person' }, 'New this stream.'));
    await rm(join(notebook, 'games', 'zelda.md'));
    expect(await tree()).toEqual({ 'notebook/people/ada.md': 'people' });
    expect(index.search('temple', 5)).toEqual([]);
    expect((await app.inject('/api/memory/note?path=notebook%2Fpeople%2Fada.md')).json()).toMatchObject({ title: 'Ada', category: 'people' });
    await app.close();
  });

  it('the notes store never writes in the notebook: a change or a delete of its note is refused, and the file is as it was', async () => {
    const raw = header({ title: 'Sam', kind: 'person' }, 'Mods on Fridays.');
    await write(notebook, 'people/sam.md', raw);
    await store.open();
    const app = Fastify();
    await memoryRoutes(app, { store, index });
    const moved = await app.inject({ method: 'PUT', url: '/api/memory/note/category', payload: { path: 'notebook/people/sam.md', category: 'work' } });
    expect(moved.statusCode).toBe(400);
    expect(moved.json().message).toMatch(/companion's notebook.*Notebook page/);
    expect((await app.inject({ method: 'DELETE', url: '/api/memory/note?path=notebook%2Fpeople%2Fsam.md' })).statusCode).toBe(400);
    await expect(store.append('notebook/people/sam.md', 'x', new Date())).rejects.toMatchObject({ statusCode: 400 });
    await expect(store.createAt('notebook/new.md', { title: 'x', category: 'topics', at: new Date() })).rejects.toMatchObject({ statusCode: 400 });
    expect(await readFile(join(notebook, 'people', 'sam.md'), 'utf8')).toBe(raw);
    expect((await readdir(notebook)).sort()).toEqual(['people']);
    await app.close();
  });

  it('a store with no notebook to show is as it always was', async () => {
    const plain = new MemoryStore(folder, new MemoryIndex(), { root: () => notes });
    await write(notebook, 'people/sam.md', 'x');
    await plain.open();
    expect(plain.list()).toEqual([]);
    await plain.refreshShown();
    expect(plain.list()).toEqual([]);
  });
});

describe('the notebook skill (the Spellbook\'s Notes chapter)', () => {
  const DRAGON = JSON.parse(readFileSync(new URL('../brain/__fixtures__/dragon-upgraded-1.2.0.spellbook.json', import.meta.url), 'utf8')) as Record<string, unknown>;
  const book = buildSpellbook(DRAGON, SPELL_SURFACE);
  const folders = { notebook: 'C:/Nakama/memories/notebook', notes: 'C:/Nakama/memories/notes' };
  const notesChapter = (opts: Parameters<typeof skillChapters>[1]) => skillChapters(book, opts).find((c) => c.id === 'notes')!;

  it('teaches the header, every kind and its folder, when to write, and names both folders', () => {
    const md = skillMarkdown(notesChapter({ notesFolder: folders.notebook, folders }));
    for (const line of ['title: Sam', 'kind: person', 'tags: [twitch, moderator]', 'created: 2026-11-23', 'updated: 2026-11-23']) expect(md, line).toContain(line);
    for (const k of NOTE_KIND_GUIDE) { expect(md, k.kind).toContain(`${k.kind} (`); expect(md, k.folder).toContain(`${k.folder}/ for ${k.kind}`); }
    // The second brain: the Brain writes in neither folder; the Data Scientist files the notes.
    expect(md).toContain("The notebook is C:/Nakama/memories/notebook: the streamer's own notes, kept by the notebook lines below.");
    expect(md).toContain('in C:/Nakama/memories/notes, filed under pillars by your Data Scientist. You write in neither folder yourself.');
    expect(md).toMatch(/Write a note when the streamer asks/);
    expect(md).toContain('chat never writes');
    expect(md).toContain('remember [people/sam] TEXT');
  });

  it('a brain with no file tools gets the same page, told through its lines', () => {
    const md = skillMarkdown(notesChapter({ folders }));
    expect(md).toContain('kind: person');
    expect(md).toContain('remember [people/sam] TEXT');
    expect(md).toContain('remember [days/2026-11-23] TEXT');
  });

  it('the page still stands with no folders known yet', () => {
    const page = noteTemplatePage(undefined, false);
    expect(page.text.join('\n')).not.toContain('undefined');
    expect(page.text).toContain('kind: person');
  });

  it('the header the skill teaches is read by the store as it is written', async () => {
    const page = noteTemplatePage(folders, true).text;
    const start = page.indexOf('---');
    const taught = page.slice(start, page.indexOf('---', start + 1) + 1).join('\n');
    await write(notebook, 'somewhere/odd.md', `${taught}\nFirst seen on a Friday.\n`);
    await store.open();
    expect(store.list()[0]).toMatchObject({ path: 'notebook/somewhere/odd.md', title: 'Sam', category: 'people', tags: ['twitch', 'moderator'], created: expect.stringContaining('2026-11-23') });
  });
});
