/** The Nakama folder's layout: notes and the notebook live under `memories/`, and a
 *  folder from before is moved in at start, with nothing copied, deleted or overwritten. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOTEBOOK_REL, NOTES_REL, notebookRootOf, notesRootOf, settleLayout } from './layout.js';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nakama-layout-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const put = async (rel: string, text = rel) => { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), text); };
const read = (rel: string) => readFile(join(root, rel), 'utf8');
const names = async (rel = '') => (await readdir(join(root, rel))).sort();

it('names the two places: memories/notes and memories/notebook, inside the Nakama folder', () => {
  expect(notesRootOf(root)).toBe(join(root, 'memories', 'notes'));
  expect(notebookRootOf(root)).toBe(join(root, 'memories', 'notebook'));
  expect([NOTES_REL, NOTEBOOK_REL]).toEqual(['memories/notes', 'memories/notebook']);
});

it('a new folder gets memories/notes and nothing else; the notebook is the notebook\'s to make', async () => {
  expect(await settleLayout(root)).toEqual({ moved: 0, left: 0, leftIn: [] });
  expect(await names()).toEqual(['memories']);
  expect(await names('memories')).toEqual(['notes']);
});

it('moves the folder as it was before the layout: every note folder, the index and the notebook, and leaves the app\'s own files', async () => {
  // A user folder as it was on 2026-11-23, by name.
  for (const f of ['games/zelda.md', 'health/2026-11-20.md', 'log/2026-11-22.md', 'people/sam.md', 'personas/tovar/memory.md', 'topics/keyboards.md', 'viewers/twitch/u1.md', 'work/site.md']) await put(f);
  await put('Index.md', '# Memories');
  await put('notebook/about-user.md', 'likes tea');
  await put('notebook/projects/stream.md');
  await put('notebook/.state.json', '{}');
  await put('nakama-memory.db', 'db');
  await put('.nakama-knowledge.json', '{}');
  await put('.tmp/x/scratch.txt');
  await put('my-own-file.txt', 'mine');

  const counts = await settleLayout(root);
  expect(counts.left).toBe(0);
  expect(counts.moved).toBe(10); // eight folders, the index, the notebook

  expect(await names()).toEqual(['.nakama-knowledge.json', '.tmp', 'memories', 'my-own-file.txt', 'nakama-memory.db']);
  expect(await names(NOTES_REL)).toEqual(['Index.md', 'games', 'health', 'log', 'people', 'personas', 'topics', 'viewers', 'work']);
  expect(await read(`${NOTES_REL}/viewers/twitch/u1.md`)).toBe('viewers/twitch/u1.md');
  expect(await names(NOTEBOOK_REL)).toEqual(['.state.json', 'about-user.md', 'projects']);
  expect(await read(`${NOTEBOOK_REL}/about-user.md`)).toBe('likes tea');
  // A second start finds nothing to do.
  expect(await settleLayout(root)).toEqual({ moved: 0, left: 0, leftIn: [] });
});

it('never overwrites: a note whose place is taken stays where it was, and the rest of its folder still moves', async () => {
  await put('people/sam.md', 'the old one');
  await put('people/kit.md', 'kit');
  await put('people/friends/ada.md', 'ada');
  await put(`${NOTES_REL}/people/sam.md`, 'the new one');
  await put('notebook/about-user.md', 'old notebook');
  await put(`${NOTEBOOK_REL}/about-user.md`, 'new notebook');

  const counts = await settleLayout(root);
  expect(counts).toMatchObject({ left: 2, leftIn: ['people', 'notebook'] });
  expect(await read(`${NOTES_REL}/people/sam.md`)).toBe('the new one');
  expect(await read('people/sam.md')).toBe('the old one'); // still there, never deleted
  expect(await read(`${NOTES_REL}/people/kit.md`)).toBe('kit');
  expect(await read(`${NOTES_REL}/people/friends/ada.md`)).toBe('ada');
  expect(await names('people')).toEqual(['sam.md']); // the emptied sub-folder is gone, the kept file is not
  expect(await read(`${NOTEBOOK_REL}/about-user.md`)).toBe('new notebook');
  expect(await read('notebook/about-user.md')).toBe('old notebook');
});

it('never follows a link: a linked note folder stays as it is, and a linked memories folder is refused', async () => {
  const elsewhere = await mkdtemp(join(tmpdir(), 'nakama-layout-out-'));
  try {
    await writeFile(join(elsewhere, 'secret.md'), 'outside');
    const linked = await symlink(elsewhere, join(root, 'games'), 'junction').then(() => true, () => false);
    if (!linked) return; // a machine that cannot make links has nothing to prove here
    const counts = await settleLayout(root);
    expect(counts).toMatchObject({ moved: 0, left: 1, leftIn: ['games'] });
    expect(await names(NOTES_REL)).toEqual([]);
    expect(await readFile(join(elsewhere, 'secret.md'), 'utf8')).toBe('outside');

    await rm(join(root, 'memories'), { recursive: true, force: true });
    await symlink(elsewhere, join(root, 'memories'), 'junction');
    await expect(settleLayout(root)).rejects.toMatchObject({ code: 'KNOWLEDGE_OUTSIDE' });
    expect((await readdir(elsewhere)).sort()).toEqual(['secret.md']); // nothing was made or moved through the link
  } finally { await rm(join(root, 'games'), { force: true }).catch(() => undefined); await rm(join(root, 'memories'), { force: true }).catch(() => undefined); await rm(elsewhere, { recursive: true, force: true }); }
});
