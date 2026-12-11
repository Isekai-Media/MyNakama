/**
 * The notes folder's own folder work for the gate's two folder operations: what a folder holds, and the
 * real rename and delete, each checked on the REAL folders first. Only the gate calls these, and only after both
 * confirmations (`pending.ts`). The notebook's folders are the notebook store's own (`memory/notebook/store.ts`).
 */
import { lstat, readdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import matter from 'gray-matter';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { isInside } from '../knowledge/paths.js';

export class FolderError extends Error {
  constructor(readonly why: 'no_such_folder' | 'outside' | 'exists') { super(why); }
}

/** The real folder of `rel` under `base`: a folder, never a link, strictly inside the real base. */
export async function realFolder(base: string, rel: string): Promise<string> {
  const abs = join(base, ...rel.split('/'));
  const info = await lstat(abs).catch(() => null);
  if (!info) throw new FolderError('no_such_folder');
  if (info.isSymbolicLink() || !info.isDirectory()) throw new FolderError('outside');
  if (!isInside(await realpath(base), await realpath(abs))) throw new FolderError('outside');
  return abs;
}

/** Every file inside a folder, by its path inside `base` (forward slashes), sorted. A link inside refuses the folder:
 *  nothing is followed out of it, and nothing is removed through one. Dot-folders are listed: they go with it. */
export async function filesUnder(base: string, rel: string): Promise<string[]> {
  const abs = await realFolder(base, rel);
  const out: string[] = [];
  const walk = async (dir: string, at: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new FolderError('outside');
      const child = `${at}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(dir, entry.name), child);
      else out.push(child);
    }
  };
  await walk(abs, rel);
  return out.sort();
}

export async function exists(base: string, rel: string): Promise<boolean> {
  return (await lstat(join(base, ...rel.split('/'))).catch(() => null)) !== null;
}

export async function removeFolder(base: string, rel: string): Promise<void> {
  await rm(await realFolder(base, rel), { recursive: true });
}

/** Move a folder to a new path; the new parent is made by the caller (`ensureWritable`). */
export async function moveFolder(base: string, from: string, to: string, targetAbs: string): Promise<void> {
  if (await exists(base, to)) throw new FolderError('exists');
  await rename(await realFolder(base, from), targetAbs);
}

/** After a rename across pillars, a note's header still names the old pillar: it follows its new folder. */
export async function retitlePillar(abs: string, pillar: string, oldPillar: string): Promise<boolean> {
  const raw = await readFile(abs, 'utf8').catch(() => null);
  if (raw === null) return false;
  let parsed: matter.GrayMatterFile<string>;
  try { parsed = matter(raw); } catch { return false; }
  const data = parsed.data as Record<string, unknown>;
  let touched = false;
  if (typeof data.pillar === 'string' && data.pillar !== pillar) { data.pillar = pillar; touched = true; }
  if (typeof data.thread === 'string') { delete data.thread; touched = true; } // the folder says the thread
  if (oldPillar !== pillar && data.pillars && typeof data.pillars === 'object' && oldPillar in (data.pillars as Record<string, unknown>)) {
    const w = data.pillars as Record<string, unknown>;
    w[pillar] = Math.max(Number(w[pillar] ?? 0) || 0, Number(w[oldPillar]) || 0);
    delete w[oldPillar];
    touched = true;
  }
  if (touched) await atomicWriteFile(abs, matter.stringify(parsed.content, data));
  return touched;
}
