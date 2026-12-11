/** The Files card is a tree that folds, the ask switch says what it does in plain words, and
 *  the "Show in the file manager" button is gone. */
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import type { NotebookTree as Tree } from '../../api/notebook.ts';
import { treeRows, visibleRows, withAncestors } from './notebookView.ts';
import { NotebookTree } from './NotebookTree.tsx';
import { ASK_PLAIN, NotebookPanel } from './NotebookPanel.tsx';

const src = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const TREE: Tree = {
  folders: ['games', 'games/nintendo', 'projects'],
  files: [
    { path: 'about-companion', ext: 'md', bytes: 1, updated: 1 },
    { path: 'games/zelda', ext: 'md', bytes: 1, updated: 1 },
    { path: 'games/nintendo/mario', ext: 'md', bytes: 1, updated: 1 },
    { path: 'projects/plan', ext: 'md', bytes: 1, updated: 1 },
  ],
  active: null, askBeforeKeeping: true, reminders: [],
};
const paths = (open: string[]) => visibleRows(treeRows(TREE), new Set(open)).map((r) => r.path);

it('folders start folded: only the root shows, and a folder shows its children only while it is open', () => {
  expect(paths([])).toEqual(['about-companion', 'games', 'projects']);
  expect(paths(['games'])).toEqual(['about-companion', 'games', 'games/nintendo', 'games/zelda', 'projects']);
  expect(paths(['games', 'games/nintendo'])).toEqual(['about-companion', 'games', 'games/nintendo', 'games/nintendo/mario', 'games/zelda', 'projects']);
  // A child folder left open stays hidden while its parent is folded.
  expect(paths(['games/nintendo'])).toEqual(['about-companion', 'games', 'projects']);
});

it('a file opened deep in the tree opens every folder above it', () => {
  expect([...withAncestors(new Set(['projects']), 'games/nintendo/mario')].sort()).toEqual(['games', 'games/nintendo', 'projects']);
  expect([...withAncestors(new Set(), 'about-companion')]).toEqual([]);
});

it('a folder row is its name with a caret and a folder icon, never a trailing slash; children sit indented under it', () => {
  const html = renderToStaticMarkup(<NotebookTree tree={TREE} open={new Set(['games'])} picked={null} onFolder={() => undefined} onFile={() => undefined} />);
  expect(html).not.toMatch(/>[a-z-]+\/</);
  expect(html).toMatch(/aria-expanded="true"[^>]*>.*?<path d="M6 9l6 6 6-6"><\/path>.*?<path d="M3 7a2/);
  expect(html).toMatch(/aria-expanded="false"[^>]*>.*?<path d="M9 6l6 6-6 6"><\/path>/);
  expect(html).toContain('>games<');
  expect(html).toMatch(/<li[^>]*pl-3[^>]*>.*?>zelda</);
  expect(html).not.toContain('>mario<');
  expect(html).not.toContain('>plan<');
});

it('a press on a folder folds or unfolds it, and picks it', () => {
  const onFolder = vi.fn();
  const onFile = vi.fn();
  const rows = (NotebookTree({ tree: TREE, open: new Set(), picked: 'games', onFolder, onFile }) as ReactElement<any>).props.children as ReactElement<any>[];
  const games = rows.find((r) => r.key === 'folder:games')!.props.children.props.children[0] as ReactElement<any>;
  expect(games.props['aria-pressed']).toBe(true);
  games.props.onClick();
  expect(onFolder).toHaveBeenCalledWith('games');
  rows.find((r) => r.key === 'file:about-companion')!.props.children.props.onClick();
  expect(onFile).toHaveBeenCalledWith('about-companion');
  // The panel folds or unfolds it, then picks it.
  expect(src('./NotebookPanel.tsx')).toContain('onFolder={(path) => { setOpenFolders((s) => toggled(s, path)); pickFolder(path); }}');
});

it('a long notebook stays readable: the list scrolls inside the card rather than stretching the page', () => {
  expect(src('./NotebookTree.tsx')).toMatch(/<ul className="[^"]*\bmax-h-\d+\b[^"]*\boverflow-y-auto\b/);
});

it('the ask switch is said in one or two plain sentences on screen; the full rules stay its hover hint', () => {
  expect(ASK_PLAIN).toBe('When you say or type "remember this", your companion tells you what it would keep and waits for your yes. Turn this off and it keeps it at once, in your own words.');
  expect(ASK_PLAIN.split(/(?<=\.)\s/).length).toBeLessThanOrEqual(2);
  const html = renderToStaticMarkup(<NotebookPanel />);
  expect(html).toContain('>When you say or type &quot;remember this&quot;');
  expect(src('./NotebookPanel.tsx')).toContain('hint={ASK_HINT}');
});

it('the "Show in the file manager" button is gone', () => {
  expect(renderToStaticMarkup(<NotebookPanel />)).not.toContain('Show in the file manager');
  expect(src('./NotebookPanel.tsx')).not.toMatch(/revealNotebook|Show in the file manager/);
});
