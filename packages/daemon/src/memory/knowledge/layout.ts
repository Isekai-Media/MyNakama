/**
 * The Nakama folder's layout (a memories folder holding a notes folder and a notebook folder, the default
 * locations):
 *
 *   <Nakama folder>/
 *     memories/
 *       notes/      people, games, topics, health, work, log, viewers, streams, … and the generated Index.md
 *       notebook/   the companion's own notes: the only folder it writes in
 *     nakama-memory.db, .nakama-knowledge.json, .tmp   (the app's own files stay beside it)
 *
 * Until this layout the note folders and the notebook sat right in the Nakama folder. `settleLayout` moves them in,
 * at every start and after a folder change, until nothing is left to move: a rename inside the one folder, so nothing
 * is copied and nothing is ever deleted or overwritten. A folder whose place is taken is merged file by file, and a
 * file whose place is taken stays where it was (counted, and said in the log). No link or junction is followed.
 */
import { lstat, mkdir, readdir, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { KNOWLEDGE_FOLDERS, ensureWritable } from './paths.js';

const MEMORIES_FOLDER = 'memories';
export const NOTES_FOLDER = 'notes';
export const NOTEBOOK_FOLDER = 'notebook';
/** The generated index the store keeps at the top of the notes. */
const INDEX_NOTE = 'Index.md';

/** Where the notes live: `<Nakama folder>/memories/notes`. */
export const notesRootOf = (root: string): string => join(root, MEMORIES_FOLDER, NOTES_FOLDER);
/** The companion's notebook: `<Nakama folder>/memories/notebook`. */
export const notebookRootOf = (root: string): string => join(root, MEMORIES_FOLDER, NOTEBOOK_FOLDER);
/** The same two places as the layout names them, for a line that says where things are (`memories/notes`). */
export const NOTES_REL = `${MEMORIES_FOLDER}/${NOTES_FOLDER}`;
export const NOTEBOOK_REL = `${MEMORIES_FOLDER}/${NOTEBOOK_FOLDER}`;

interface LayoutCounts {
  /** Folders and files moved into the layout. */
  moved: number;
  /** Files that could not move (their place was taken, or the file was held open): they stay where they were. */
  left: number;
  /** The top-level names that still hold something after the pass. */
  leftIn: string[];
}

const kind = async (path: string): Promise<'dir' | 'file' | 'link' | 'other' | null> => {
  const info = await lstat(path).catch(() => null);
  if (!info) return null;
  return info.isSymbolicLink() ? 'link' : info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other';
};

/** Move the files of `from` into `to` one by one, never onto a file that is there, never through a link. Empty
 *  folders left behind are removed (an empty folder holds nothing to lose). */
async function mergeInto(from: string, to: string, counts: LayoutCounts): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name), target = join(to, entry.name);
    const what = await kind(source);
    if (what === 'dir') {
      const there = await kind(target);
      if (there === null && (await rename(source, target).then(() => true, () => false))) { counts.moved++; continue; }
      if (there === 'dir' || there === null) await mergeInto(source, target, counts);
      else counts.left++;
    } else if (what === 'file') {
      if ((await kind(target)) === null && (await rename(source, target).then(() => true, () => false))) counts.moved++;
      else counts.left++;
    } else counts.left++; // a link is never followed, and never moved
  }
  await rmdir(from).catch(() => undefined); // only an empty folder goes
}

/**
 * Put one Nakama folder into the layout. Makes `memories/notes` (one level at a time, never through a link: a link
 * there is refused, `KNOWLEDGE_OUTSIDE`), then moves each old top-level note folder, the old `Index.md` and the old
 * `notebook` to its place. Safe to run at every start: with nothing left to move it only looks.
 */
export async function settleLayout(root: string): Promise<LayoutCounts> {
  const counts: LayoutCounts = { moved: 0, left: 0, leftIn: [] };
  await ensureWritable(root, `${NOTES_REL}/${INDEX_NOTE}`);
  const moves: Array<[from: string, to: string]> = [
    ...KNOWLEDGE_FOLDERS.map((f): [string, string] => [f, join(notesRootOf(root), f)]),
    [INDEX_NOTE, join(notesRootOf(root), INDEX_NOTE)],
    [NOTEBOOK_FOLDER, notebookRootOf(root)],
  ];
  for (const [name, target] of moves) {
    const source = join(root, name);
    const what = await kind(source);
    if (what === null) continue;
    const before = counts.left;
    const there = await kind(target);
    if (what === 'link' || what === 'other') counts.left++;
    else if (there === null && (await rename(source, target).then(() => true, () => false))) counts.moved++;
    else if (what === 'dir' && (there === 'dir' || there === null)) await mergeInto(source, target, counts);
    else counts.left++;
    if (counts.left > before) counts.leftIn.push(name);
  }
  return counts;
}
