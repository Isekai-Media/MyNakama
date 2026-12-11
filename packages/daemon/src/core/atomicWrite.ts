import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Write a file atomically — write to `<path>.tmp` first, then rename.
 * On NTFS the rename is atomic when both paths share a volume (always the
 * case here — everything lives under `<dataDir>`). On rename failure (handle
 * held open, transient AV scan), the tmp file is cleaned up and the original
 * is left untouched; the caller gets the fs error.
 *
 * Adapted from an earlier Nakama prototype. Kept in-tree so Nakama stands on its own, with no extra dependency.
 */
export async function atomicWriteFile(filepath: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(filepath), { recursive: true });
  const tmp = `${filepath}.tmp`;
  try {
    await writeFile(tmp, content);
    await rename(tmp, filepath);
  } catch (err) {
    try {
      await unlink(tmp);
    } catch {
      /* best-effort */
    }
    throw err;
  }
}
