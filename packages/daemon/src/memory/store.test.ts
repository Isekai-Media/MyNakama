/** The second brain's store: plain notes under <dataDir>/memory, one write API, nothing leaves the machine. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore, MEMORY_SECTIONS } from './store.js';
import { MemoryIndex } from './search.js';

let dir: string;
let store: MemoryStore;
let index: MemoryIndex;
const at = new Date('2026-10-16T09:30:00.000Z');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-memory-'));
  index = new MemoryIndex();
  store = new MemoryStore(dir, index);
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('the tree', () => {
  it('creates the descriptive folders and an index.md', async () => {
    await store.open();
    const names = await readdir(join(dir, 'memory'));
    for (const section of MEMORY_SECTIONS) expect(names).toContain(section);
    expect(MEMORY_SECTIONS).toEqual(['people', 'games', 'topics', 'health', 'work', 'log']);
    expect(await readFile(join(dir, 'memory', 'index.md'), 'utf8')).toContain('# Memories');
  });

  it('adopts what is already there, byte for byte: the first meeting and old people notes are never moved or changed', async () => {
    await mkdir(join(dir, 'memory', 'people'), { recursive: true });
    const meeting = '# The first meeting\n\n## 2026-10-16\n\n**What should I call you?**\n> Mo\n';
    const mom = 'Calls on Sundays.\n';
    await writeFile(join(dir, 'memory', 'first-meeting.md'), meeting);
    await writeFile(join(dir, 'memory', 'people', 'mom.md'), mom);
    await store.open();
    expect(await readFile(join(dir, 'memory', 'first-meeting.md'), 'utf8')).toBe(meeting);
    expect(await readFile(join(dir, 'memory', 'people', 'mom.md'), 'utf8')).toBe(mom);
    const paths = (await store.list()).map((n) => n.path);
    expect(paths).toContain('first-meeting.md');
    expect(paths).toContain('people/mom.md');
    expect(index.search('sundays').map((h) => h.path)).toEqual(['people/mom.md']);
    expect(index.search('mo').map((h) => h.path)).toContain('first-meeting.md');
    const idx = await readFile(join(dir, 'memory', 'index.md'), 'utf8');
    expect(idx).toContain('[[first-meeting]]');
    expect(idx).toContain('[[people/mom]]');
  });
});

describe('the one write API', () => {
  it('create writes one note per subject with a small frontmatter, and never overwrites', async () => {
    await store.open();
    const note = await store.create({ section: 'games', subject: 'Hollow Knight', body: 'Loves the music.', tags: ['metroidvania'], at });
    expect(note.path).toBe('games/hollow-knight.md');
    const raw = await readFile(join(dir, 'memory', 'games', 'hollow-knight.md'), 'utf8');
    expect(raw).toMatch(/^---\ntitle: Hollow Knight\n/);
    expect(raw).toContain('tags:');
    expect(raw).toContain('Loves the music.');
    const again = await store.create({ section: 'games', subject: 'Hollow Knight', body: 'other', at });
    expect(again.body).toContain('Loves the music.');
    expect(again.body).not.toContain('other');
  });

  it('nested subjects (per-viewer and per-game sub-trees) stay inside their section', async () => {
    await store.open();
    const viewer = await store.create({ section: 'people', sub: ['viewers', 'twitch'], subject: 'AnimeFan42', at });
    expect(viewer.path).toBe('people/viewers/twitch/animefan42.md');
  });

  it('append adds a dated line; update changes only what it names; link adds a wikilink once', async () => {
    await store.open();
    const sam = await store.create({ section: 'people', subject: 'Sam', at });
    const game = await store.create({ section: 'games', subject: 'Celeste', at });
    await store.append(sam.path, 'Talked about the summit.', at);
    await store.update(sam.path, { tags: ['friend'] });
    await store.link(sam.path, game.path);
    await store.link(sam.path, game.path);
    const raw = await readFile(join(dir, 'memory', 'people', 'sam.md'), 'utf8');
    expect(raw).toContain('- 2026-10-16: Talked about the summit.');
    expect(raw).toContain('friend');
    expect(raw.match(/\[\[games\/celeste\]\]/g)).toHaveLength(1);
    expect(index.search('summit').map((h) => h.path)).toEqual(['people/sam.md']);
  });

  it('refuses a path outside the memory folder or not a note', async () => {
    await store.open();
    for (const bad of ['../settings.json', '/etc/x.md', 'people/../../x.md', 'people/x.txt', 'C:\\x.md']) {
      await expect(store.append(bad, 'x', at)).rejects.toThrow();
    }
    await expect(stat(join(dir, 'settings.json'))).rejects.toThrow();
  });

  it('a section that is not in the tree is refused', async () => {
    await store.open();
    await expect(store.create({ section: 'secrets' as never, subject: 'x', at })).rejects.toThrow('section');
  });

  it('every write refreshes index.md', async () => {
    await store.open();
    await store.create({ section: 'topics', subject: 'Sourdough', at });
    expect(await readFile(join(dir, 'memory', 'index.md'), 'utf8')).toContain('[[topics/sourdough]]');
  });
});

describe('categories, the map\'s data, and the customer\'s own writes', () => {
  it('a filed note carries its domain in a category: line; reading gives the first line and the links', async () => {
    await store.open();
    const sam = await store.create({ section: 'people', subject: 'Sam', body: 'Chatted twice.', at });
    expect(await readFile(join(dir, 'memory', sam.path), 'utf8')).toMatch(/^category: people$/m);
    const log = await store.create({ section: 'log', subject: '2026-10-16', at });
    await store.link(log.path, sam.path);
    const meta = store.list().find((n) => n.path === log.path)!;
    expect(meta).toMatchObject({ category: 'log', links: ['people/sam.md'] });
    expect(store.list().find((n) => n.path === sam.path)).toMatchObject({ category: 'people', firstLine: 'Chatted twice.' });
  });

  it('classify writes category: and tags: by rules; a category the customer chose is kept', async () => {
    await store.open();
    const n = await store.create({ section: 'topics', subject: 'Tea', body: 'Green tea, green tea, green tea in the morning.', at });
    await store.classify(n.path, { names: [] }, at);
    let raw = await readFile(join(dir, 'memory', n.path), 'utf8');
    expect(raw).toMatch(/^category: topics$/m);
    expect(raw).toMatch(/^tags:/m);
    expect((await store.read(n.path)).tags).toContain('green');
    await store.setCategory(n.path, 'health', at);
    await store.classify(n.path, { names: [] }, at);
    raw = await readFile(join(dir, 'memory', n.path), 'utf8');
    expect(raw).toMatch(/^category: health$/m);
    expect(raw).toMatch(/^categoryBy: you$/m);
  });

  it('a note outside the folders still has a domain, by rules, without being rewritten', async () => {
    await mkdir(join(dir, 'memory'), { recursive: true });
    const raw = '**Hi. What should I call you?**\n> Mo\n';
    await writeFile(join(dir, 'memory', 'first-meeting.md'), raw);
    await store.open();
    expect(store.list().find((n) => n.path === 'first-meeting.md')?.category).toBe('topics');
    expect(await readFile(join(dir, 'memory', 'first-meeting.md'), 'utf8')).toBe(raw);
  });

  it('delete is a real delete of the file, and the index and index.md forget it', async () => {
    await store.open();
    const n = await store.create({ section: 'games', subject: 'Hades', body: 'roguelike', at });
    expect(index.search('roguelike')).toHaveLength(1);
    await store.delete(n.path);
    await expect(stat(join(dir, 'memory', n.path))).rejects.toThrow();
    expect(store.list().some((x) => x.path === n.path)).toBe(false);
    expect(index.search('roguelike')).toEqual([]);
    expect(await readFile(join(dir, 'memory', 'index.md'), 'utf8')).not.toContain('Hades');
  });

  it('delete refuses the generated index, a path outside the folder, and a note that is not there', async () => {
    await store.open();
    await expect(store.delete('index.md')).rejects.toThrow();
    await expect(store.delete('../settings.md')).rejects.toThrow();
    await expect(store.delete('games/nothing.md')).rejects.toThrow();
  });

  it('a wrong category is refused', async () => {
    await store.open();
    const n = await store.create({ section: 'games', subject: 'Hades', at });
    await expect(store.setCategory(n.path, 'snacks' as never, at)).rejects.toThrow('category');
  });
});

describe('under the knowledge root (the Nakama Knowledge Root contract)', () => {
  it('notes live directly in the root, the index is Index.md, a daemon-built path is created once, dot-folders are never read', async () => {
    const root = join(dir, 'root');
    await mkdir(join(root, '.tmp'), { recursive: true });
    await writeFile(join(root, '.tmp', 'scratch.md'), '---\ntitle: scratch\n---\nscratch');
    await mkdir(join(root, '.obsidian'), { recursive: true });
    await writeFile(join(root, '.obsidian', 'workspace.md'), 'obsidian');
    const rooted = new MemoryStore(dir, new MemoryIndex(), { root });
    await rooted.open();
    const n = await rooted.createAt('events/2026-11-04.md', { title: 'Events 2026-11-04', category: 'log', tags: ['events'], at });
    const again = await rooted.createAt('events/2026-11-04.md', { title: 'other', category: 'log', at });
    expect(again.title).toBe('Events 2026-11-04');
    expect(await readFile(join(root, 'events', '2026-11-04.md'), 'utf8')).toContain('title: Events 2026-11-04');
    expect(await readFile(join(root, 'Index.md'), 'utf8')).toContain('[[events/2026-11-04]]');
    expect(rooted.list().map((x) => x.path)).toEqual([n.path]);
    await expect(rooted.createAt('../escape.md', { title: 'x', category: 'log', at })).rejects.toThrow();
    await expect(stat(join(dir, 'memory'))).rejects.toThrow(); // nothing in the legacy folder
  });

  it('the root can change under the store: reopen adopts the new root\u2019s notes and forgets the old', async () => {
    let root = join(dir, 'a');
    const rooted = new MemoryStore(dir, new MemoryIndex(), { root: () => root });
    await rooted.open();
    await rooted.createAt('topics/x.md', { title: 'x', category: 'topics', at });
    root = join(dir, 'b');
    await mkdir(join(root, 'topics'), { recursive: true });
    await writeFile(join(root, 'topics', 'y.md'), '---\ntitle: y\n---\ny');
    await rooted.reopen();
    expect(rooted.list().map((x) => x.path)).toEqual(['topics/y.md']);
  });
});

