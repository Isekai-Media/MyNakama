/**
 * `.tmp/`, the agent's scratch under the knowledge root (the contract's .tmp section; review 7c). A job's scratch is
 * `<root>/.tmp/<uuid>/`, made on demand and removed in a `finally`; its name is never the job's text. The start sweep
 * empties `.tmp` only when the root carries the marker, `lstat`s `.tmp` first and refuses a link or junction, removes
 * a link inside it as a link (never going through it), deletes only inside the real path of `.tmp`, and logs one line.
 * Nothing under `.tmp` is knowledge: the store, the index and the migration skip every dot-folder.
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rm, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { isInside } from './paths.js';
import { readMarker, TMP_FOLDER } from './root.js';

interface SweepLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** Run `job` with its own scratch folder, removed afterwards whatever happens. `job` names the work in logs only. */
export async function withScratch<T>(root: string, _job: string, run: (dir: string) => Promise<T>): Promise<T> {
  const tmp = join(root, TMP_FOLDER);
  await mkdir(tmp, { recursive: true });
  const dir = join(tmp, randomUUID());
  await mkdir(dir);
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Remove one entry: a link as a link, a folder by walking it (never through a link), a file by unlinking it. */
async function remove(path: string, realTmp: string): Promise<void> {
  if (!isInside(realTmp, path)) throw new Error(`refusing to delete outside .tmp: ${path}`);
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    // A directory junction on Windows is removed with rmdir; a file link with unlink. Neither follows it.
    await unlink(path).catch(() => rmdir(path));
    return;
  }
  if (info.isDirectory()) {
    for (const entry of await readdir(path)) await remove(join(path, entry), realTmp);
    await rmdir(path);
    return;
  }
  await unlink(path);
}

/** The daemon-start sweep. Returns how many top-level entries it removed. */
export async function sweepTmp(root: string, log: SweepLog): Promise<number> {
  if (!(await readMarker(root))) {
    log.warn({ root }, 'knowledge .tmp not swept: the folder is not marked as a knowledge root');
    return 0;
  }
  const tmp = join(root, TMP_FOLDER);
  const info = await lstat(tmp).catch(() => null);
  if (!info) return 0;
  if (info.isSymbolicLink()) {
    log.warn({ root }, 'knowledge .tmp is a link: not swept');
    return 0;
  }
  if (!info.isDirectory()) {
    log.warn({ root }, 'knowledge .tmp is not a folder: not swept');
    return 0;
  }
  const realRoot = await realpath(root);
  const realTmp = await realpath(tmp);
  if (!isInside(realRoot, realTmp)) {
    log.warn({ root }, 'knowledge .tmp resolves outside the root: not swept');
    return 0;
  }
  const entries = await readdir(realTmp);
  for (const entry of entries) await remove(join(realTmp, entry), realTmp);
  log.info({ root, entries: entries.length }, `knowledge .tmp swept: ${entries.length} entries`);
  return entries.length;
}
