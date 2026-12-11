/**
 * The notebook's one-time move into the notes folder. Until then the notebook lived
 * in `<dataDir>/notebook`; now it is the Brain's notes root, `<notes folder>/notebook`. On the first open of a notes
 * root that has no notebook yet, the old one is COPIED in: nothing at the source is moved or deleted, nothing in the
 * target is overwritten, and no link or junction is followed (the knowledge migration's rules, memory/knowledge/migrate.ts).
 */
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** How many files the copy takes at most: a notebook is small (store caps); a folder far larger is not one. */
const MAX_FILES = 5_000;

/** Copies `from` into `to` when `to` does not exist yet. The count of files copied; 0 when there was nothing to do. */
export async function copyLegacyNotebook(from: string, to: string): Promise<number> {
  if (await lstat(to).then(() => true, () => false)) return 0;
  const top = await lstat(from).catch(() => null);
  if (!top || !top.isDirectory() || top.isSymbolicLink()) return 0;
  let copied = 0;
  const walk = async (src: string, dst: string): Promise<void> => {
    await mkdir(dst, { recursive: true });
    for (const entry of await readdir(src, { withFileTypes: true })) {
      if (copied >= MAX_FILES) return;
      const s = join(src, entry.name), d = join(dst, entry.name);
      const info = await lstat(s);
      if (info.isSymbolicLink()) continue; // a link is never followed
      if (info.isDirectory()) await walk(s, d);
      else if (info.isFile()) {
        await copyFile(s, d, constants.COPYFILE_EXCL).then(() => { copied++; }, (error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
      }
    }
  };
  await walk(from, to);
  return copied;
}
