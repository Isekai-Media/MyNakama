/** The Notebook tab's view model: pure, so the page stays a thin render of it. */
import type { NotebookFileMeta } from '../../api/notebook.ts';

export interface TreeRow {
  kind: 'folder' | 'file';
  path: string;
  name: string;
  depth: number;
  note?: string;
  skipped?: boolean;
}

const SKIPPED_NOTE = { too_big: 'too big', link: 'a link, not read' } as const;

/** The notebook's two seeded pages, in the order the root shows them: on the very top (2026-11-25). */
const ROOT_FIRST = ['about-companion', 'about-user'] as const;
const rootRank = (path: string): number => { const i = (ROOT_FIRST as readonly string[]).indexOf(path); return i < 0 ? ROOT_FIRST.length : i; };

/** The folder tree as indented rows. At the root its files come first, About Companion and About User at the very
 *  top, then its folders (round 2); inside a folder, its folders first, then its files, each by name. */
export function treeRows(tree: { folders: readonly string[]; files: readonly NotebookFileMeta[] }): TreeRow[] {
  const out: TreeRow[] = [];
  const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const leaf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  const visit = (folder: string, depth: number) => {
    const folders = () => {
      for (const f of tree.folders.filter((x) => parentOf(x) === folder).sort()) {
        out.push({ kind: 'folder', path: f, name: leaf(f), depth });
        visit(f, depth + 1);
      }
    };
    const files = () => {
      const here = tree.files.filter((x) => parentOf(x.path) === folder)
        .sort((a, b) => (folder === '' ? rootRank(a.path) - rootRank(b.path) : 0) || a.path.localeCompare(b.path));
      for (const f of here) {
        const name = f.ext === 'txt' ? `${leaf(f.path)}.txt` : leaf(f.path);
        out.push({ kind: 'file', path: f.path, name, depth, ...(f.skipped ? { note: SKIPPED_NOTE[f.skipped], skipped: true } : {}) });
      }
    };
    if (folder === '') { files(); folders(); } else { folders(); files(); }
  };
  visit('', 0);
  return out;
}

/** The folders above `path`, nearest last: `games/nintendo/mario` → `games`, `games/nintendo`. */
const ancestors = (path: string): string[] =>
  path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** The rows on show: a row shows only while every folder above it is open; folders start folded,
 *  so a notebook of hundreds of files opens as its root. */
export const visibleRows = (rows: readonly TreeRow[], open: ReadonlySet<string>): TreeRow[] =>
  rows.filter((r) => ancestors(r.path).every((a) => open.has(a)));

/** `open` with every folder above `path` opened, so a file opened deep in the tree is on show. */
export const withAncestors = (open: ReadonlySet<string>, path: string): Set<string> => new Set([...open, ...ancestors(path)]);

/** `open` with `folder` folded if it was open, opened if it was folded. */
export const toggled = (open: ReadonlySet<string>, folder: string): Set<string> => {
  const next = new Set(open);
  if (!next.delete(folder)) next.add(folder);
  return next;
};

export function folderDeleteQuestion(folder: string, files: number): string {
  return `Delete the folder "${folder}" and the ${files} ${files === 1 ? 'file' : 'files'} in it?`;
}

export function folderRenameQuestion(folder: string, to: string, files: number): string {
  return `Rename the folder "${folder}" to "${to}"? The ${files} ${files === 1 ? 'file' : 'files'} in it move with it.`;
}

/** A dated entry line the door writes (`- 2026-11-14 18:03 (voice): text`, or `(companion)` for the companion's own
 *  words kept on the streamer's yes), split for the page; null for any other line. */
export function entryWhen(line: string): { when: string; by: string; text: string } | null {
  const m = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \((voice|companion|app)\): (.*)$/.exec(line);
  return m ? { when: m[1]!, by: m[2]!, text: m[3]! } : null;
}

export const filesInFolder = (files: readonly NotebookFileMeta[], folder: string): number =>
  files.filter((f) => f.path.startsWith(`${folder}/`)).length;

/** A notebook file as the page says it: its name inside the notebook (`games/zelda`, `todo.txt`), never a disk path.
 *  The daemon's paths here are already relative to the notebook, so this only adds the `.txt` a text file keeps. */
export const showNote = (path: string, ext?: string): string => (ext === 'txt' ? `${path}.txt` : path);

/** A tree row's indent, as a literal class per depth (Tailwind reads only whole class names); deeper rows stay at the last. */
const INDENT = ['pl-0', 'pl-3', 'pl-6', 'pl-9', 'pl-12'] as const;
export const indentClass = (depth: number): string => INDENT[Math.min(depth, INDENT.length - 1)]!;
