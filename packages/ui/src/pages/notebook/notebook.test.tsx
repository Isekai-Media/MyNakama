/** The Notebook tab: the tree, one file, the owner's writes, and nothing on stream. */
import { expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import { MemoryPage } from '../memory/MemoryPage.tsx';
import { NotebookPanel, NOTEBOOK_SENTENCE, ASK_LABEL } from './NotebookPanel.tsx';
import { folderDeleteQuestion, treeRows, entryWhen } from './notebookView.ts';

const SRC = fileURLToPath(new URL('../..', import.meta.url));

it('the Memory page has a Notebook tab', () => {
  // The page sits in the app's frame, which reads the router (AppPage), as it does in the app.
  expect(renderToStaticMarkup(<MemoryRouter><MemoryPage /></MemoryRouter>)).toContain('>Notebook<');
});

it('the panel says what the notebook is and carries the ask switch', () => {
  const html = renderToStaticMarkup(<NotebookPanel />);
  expect(html).toContain(NOTEBOOK_SENTENCE);
  expect(html).toContain(ASK_LABEL);
  expect(NOTEBOOK_SENTENCE).toMatch(/your own words, spoken or typed/i);
});

it('the tree: the root files on top, About Companion and About User first; inside a folder, folders before files; a skipped file marked', () => {
  const rows = treeRows({
    folders: ['games', 'games/nintendo'],
    files: [
      { path: 'about-user', ext: 'md', bytes: 10, updated: 2 },
      { path: 'about-companion', ext: 'md', bytes: 10, updated: 2 },
      { path: 'games/zelda', ext: 'md', bytes: 10, updated: 1 },
      { path: 'games/nintendo/mario', ext: 'txt', bytes: 10, updated: 1 },
      { path: 'planted', ext: 'md', bytes: 99_000, updated: 1, skipped: 'too_big' },
    ],
  });
  expect(rows.map((r) => `${'  '.repeat(r.depth)}${r.kind}:${r.name}${r.note ? ` (${r.note})` : ''}`)).toEqual([
    'file:about-companion',
    'file:about-user',
    'file:planted (too big)',
    'folder:games',
    '  folder:nintendo',
    '    file:mario.txt',
    '  file:zelda',
  ]);
});

it('a folder delete asks with the count of files inside', () => {
  expect(folderDeleteQuestion('games', 3)).toBe('Delete the folder "games" and the 3 files in it?');
  expect(folderDeleteQuestion('games', 1)).toBe('Delete the folder "games" and the 1 file in it?');
});

it('an entry line shows when, by whom and what was said', () => {
  expect(entryWhen('- 2026-11-14 18:03 (voice): likes tea')).toEqual({ when: '2026-11-14 18:03', by: 'voice', text: 'likes tea' });
  expect(entryWhen('plain text')).toBeNull();
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}

it('never on stream: only the Notebook page imports the notebook client', () => {
  const importsClient = /\bfrom\s+['"][^'"]*\/api\/notebook(\.ts)?['"]/;
  const users = walk(SRC).filter((p) => importsClient.test(readFileSync(p, 'utf8'))).map((p) => relative(SRC, p).replace(/\\/g, '/'));
  for (const u of users) expect(u.startsWith('pages/notebook/'), u).toBe(true);
  expect(users.length).toBeGreaterThan(0);
});

it('a file is said by its notebook name, never a disk path; rows indent by depth and stop at the deepest step', async () => {
  const { showNote, indentClass } = await import('./notebookView.ts');
  expect(showNote('games/zelda')).toBe('games/zelda');
  expect(showNote('todo', 'txt')).toBe('todo.txt');
  expect(indentClass(0)).toBe('pl-0');
  expect(indentClass(2)).toBe('pl-6');
  expect(indentClass(9)).toBe('pl-12');
});
