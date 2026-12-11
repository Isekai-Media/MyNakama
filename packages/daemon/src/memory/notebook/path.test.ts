/** The notebook's root and link rules (§ D1, § D3.7, § D8.9, § D8.13, § D8.14, § D9 "The root and links"). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { link, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confirmInside, linkCountOk, notebookPath, openNotebookRoot } from './path.js';

let base: string;
let root: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-nbpath-')); root = join(base, 'notebook'); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const exists = (p: string) => stat(p).then(() => true, () => false);
const why = (p: Promise<unknown>) => p.then(() => 'ok', (e: { why?: string }) => e.why ?? 'threw');

describe('the root', () => {
  it('is made on first use', async () => {
    await openNotebookRoot(root);
    expect((await lstat(root)).isDirectory()).toBe(true);
  });
  it('a root that is a junction is refused (unavailable), so nothing passes as inside it', async () => {
    await mkdir(join(base, 'elsewhere'));
    try { await symlink(join(base, 'elsewhere'), root, 'junction'); } catch { return; }
    expect(await why(openNotebookRoot(root))).toBe('unavailable');
    expect(await why(notebookPath(root, 'x'))).toBe('unavailable');
    expect(await exists(join(base, 'elsewhere', 'x.md'))).toBe(false);
  });
});

describe('notebookPath', () => {
  beforeEach(async () => { await openNotebookRoot(root); });
  it('gives the checked .md path and makes its folders', async () => {
    const p = await notebookPath(root, 'Games/Zelda');
    expect(p).toBe(join(root, 'games', 'zelda.md'));
    expect(await exists(join(root, 'games'))).toBe(true);
  });
  it('a .txt by the same stem when asked', async () => {
    expect(await notebookPath(root, 'a', { ext: 'txt' })).toBe(join(root, 'a.txt'));
  });
  it('a refused path creates no folder at all', async () => {
    expect(await why(notebookPath(root, 'made/../../x'))).toBe('bad_name');
    expect(await exists(join(root, 'made'))).toBe(false);
  });
  it('a junction planted at a subfolder is refused', async () => {
    await mkdir(join(base, 'elsewhere'));
    try { await symlink(join(base, 'elsewhere'), join(root, 'notes'), 'junction'); } catch { return; }
    expect(await why(notebookPath(root, 'notes/x'))).toBe('bad_name');
  });
  it('a folder where the file goes is refused', async () => {
    await mkdir(join(root, 'games.md'));
    expect(await why(notebookPath(root, 'games'))).toBe('bad_name');
  });
  it('a hard-linked file is refused and its outside twin is unchanged', async () => {
    await writeFile(join(base, 'outside.md'), 'secret');
    await link(join(base, 'outside.md'), join(root, 'twin.md'));
    expect(await why(notebookPath(root, 'twin'))).toBe('bad_name');
    expect(await readFile(join(base, 'outside.md'), 'utf8')).toBe('secret');
  });
  it('a reported link count of 0 or none fails closed', async () => {
    await writeFile(join(root, 'odd.md'), 'x');
    const real = lstat;
    const stub = (n: number | undefined) => async (p: string) => {
      const info = await real(p);
      if (!p.endsWith('odd.md')) return info;
      return Object.assign(Object.create(Object.getPrototypeOf(info)), info, { nlink: n });
    };
    expect(await why(notebookPath(root, 'odd', { lstat: stub(0) }))).toBe('bad_name');
    expect(await why(notebookPath(root, 'odd', { lstat: stub(undefined) }))).toBe('bad_name');
    expect(await why(notebookPath(root, 'odd', { lstat: stub(1) }))).toBe('ok');
  });
  it('a read path (create: false) makes no folder and refuses a missing parent', async () => {
    expect(await why(notebookPath(root, 'nowhere/x', { create: false }))).toBe('ok');
    expect(await exists(join(root, 'nowhere'))).toBe(false);
  });
});

describe('linkCountOk', () => {
  it('only exactly 1 is ok', () => {
    expect(linkCountOk({ nlink: 1 })).toBe(true);
    expect(linkCountOk({ nlink: 2 })).toBe(false);
    expect(linkCountOk({ nlink: 0 })).toBe(false);
    expect(linkCountOk({})).toBe(false);
  });
});

describe('the race of D8.14: the parent swapped for a junction after the check', () => {
  it('confirmInside removes what was written outside and refuses', async () => {
    await openNotebookRoot(root);
    await mkdir(join(base, 'elsewhere'));
    try { await symlink(join(base, 'elsewhere'), join(root, 'swapped'), 'junction'); } catch { return; }
    // As if the rename landed through the swapped folder:
    await writeFile(join(base, 'elsewhere', 'x.md'), 'written');
    expect(await confirmInside(root, join(root, 'swapped', 'x.md'))).toBe(false);
    expect(await exists(join(base, 'elsewhere', 'x.md'))).toBe(false);
  });
  it('a file inside is confirmed and kept', async () => {
    await openNotebookRoot(root);
    await writeFile(join(root, 'x.md'), 'kept');
    expect(await confirmInside(root, join(root, 'x.md'))).toBe(true);
    expect(await exists(join(root, 'x.md'))).toBe(true);
  });
});
