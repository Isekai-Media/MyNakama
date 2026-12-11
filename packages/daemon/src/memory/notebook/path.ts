/**
 * `notebookPath`, the ONE path builder for every notebook read and write (§ D1, security § 1). It parses first
 * and touches the disk last:
 *   1. the name rule (`names.ts`), before any disk call;
 *   2. the root is `lstat`-ed (a link or junction root is refused) and realpathed, and every existing middle folder
 *      is `lstat`-ed, BEFORE any `mkdir`, so a refused path creates nothing;
 *   3. `ensureWritable(root, rel)` (`memory/knowledge/paths.ts`, unchanged) makes the folders and checks the real parent;
 *   4. the final segment is `lstat`-ed: a link, a folder where a file goes, or a file whose link count is not exactly
 *      1 (a hard link; ruling, item 2; an unknown count fails closed) is refused.
 *
 * The window between this check and the write's rename is ACCEPTED (ruling, item 1: the daemon is the only
 * writer, so a race needs a local process that already owns the machine). `confirmInside` narrows it further: after a
 * rename the writer realpaths the file's parent again and removes what it wrote if that is outside the root (D8.14).
 */
import { lstat as fsLstat, mkdir, realpath, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ensureWritable, isInside } from '../knowledge/paths.js';
import { foldNotePath, type NoteExt } from './names.js';

type PathRefusal = 'bad_name' | 'unavailable';

export class NotebookPathError extends Error {
  constructor(readonly why: PathRefusal, message: string) { super(message); }
}

type LstatFn = (path: string) => Promise<{ isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean; nlink?: number }>;

/** Exactly one name for the file: a hard link (2 or more) or a count the file system does not report (0, none) fails. */
export function linkCountOk(info: { nlink?: number }): boolean {
  return info.nlink === 1;
}

/** Make the root on first use and refuse it when it is a link or a junction. Returns the real root. */
export async function openNotebookRoot(root: string, lstat: LstatFn = fsLstat): Promise<string> {
  let info = await lstat(root).catch(() => null);
  if (!info) {
    await mkdir(root, { recursive: true }).catch(() => undefined);
    info = await lstat(root).catch(() => null);
  }
  if (!info || info.isSymbolicLink() || !info.isDirectory()) throw new NotebookPathError('unavailable', 'the notebook root is not a plain folder');
  return realpath(root);
}

interface NotebookPathOptions {
  /** The extension the door adds; `.md` unless the owner made a `.txt`. */
  ext?: NoteExt;
  /** false for a read: no folder is made, and a missing parent is fine (the file is simply not there). */
  create?: boolean;
  /** For tests: a stat that reports what a stranger file system would. */
  lstat?: LstatFn;
}

/** The checked absolute path of a note (`games/zelda` → `<root>/games/zelda.md`). Throws `NotebookPathError`. */
export async function notebookPath(root: string, rel: unknown, opts: NotebookPathOptions = {}): Promise<string> {
  const lstat = opts.lstat ?? fsLstat;
  const folded = foldNotePath(rel);
  if (folded === null) throw new NotebookPathError('bad_name', 'the name breaks the notebook rule');
  const realRoot = await openNotebookRoot(root, lstat);
  const parts = folded.split('/');
  const file = `${parts.pop()!}.${opts.ext ?? 'md'}`;
  // Every folder that exists is checked before anything is made.
  let dir = root;
  let missing = false;
  for (const part of parts) {
    dir = join(dir, part);
    const info = await lstat(dir).catch(() => null);
    if (!info) { missing = true; break; }
    if (info.isSymbolicLink() || !info.isDirectory()) throw new NotebookPathError('bad_name', 'a folder on the path is a link or a file');
  }
  if (!missing) {
    const realParent = await realpath(dir);
    if (realParent !== realRoot && !isInside(realRoot, realParent)) throw new NotebookPathError('bad_name', 'outside the notebook');
  }
  const target = join(root, ...parts, file);
  if (opts.create === false) {
    if (missing) return target;
  } else {
    try {
      await ensureWritable(root, [...parts, file].join('/'));
    } catch {
      throw new NotebookPathError('bad_name', 'outside the notebook');
    }
  }
  const info = await lstat(target).catch(() => null);
  if (info && (info.isSymbolicLink() || !info.isFile() || !linkCountOk(info))) {
    throw new NotebookPathError('bad_name', 'the file is a link, a folder or a hard link');
  }
  return target;
}

/** After a rename: the file's real parent must still be inside the real root; if not, remove it and say no (D8.14). */
export async function confirmInside(root: string, file: string): Promise<boolean> {
  try {
    const realRoot = await realpath(root);
    const realParent = await realpath(dirname(file));
    if (realParent === realRoot || isInside(realRoot, realParent)) return true;
  } catch {
    /* an unreadable parent is not inside */
  }
  await unlink(file).catch(() => undefined);
  return false;
}
