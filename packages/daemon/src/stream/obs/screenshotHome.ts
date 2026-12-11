/**
 * The OBS screenshots' one home: `<dataDir>/screenshots/obs/YYYY-MM-DD/<HHmmss>-<scene>.jpg`. A look is written to
 * `scene-look/` alone (so the describer's folder holds only that picture), described, then MOVED here by `keepLook`:
 * one copy at any moment, and none when the move fails (the picture is deleted and the failure logged).
 *
 * The scene name is outside text (a streamer names scenes, a scene can be named anything): `sceneSlug` keeps a short
 * run of plain characters, and the file never lands outside its day folder. The prune removes whole day folders only,
 * directly inside the root, and never follows a link or a junction. Nothing here throws.
 */
import { lstat, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { logger } from '../../core/logger.js';

/** The root under the data folder. */
export const SCREENSHOTS_SUBDIR = join('screenshots', 'obs');
/** A day folder's name. */
const DAY_FOLDER = /^\d{4}-\d{2}-\d{2}$/;
/** The longest scene part of a file name. */
export const SCENE_SLUG_MAX_CHARS = 40;
/** The scene part when nothing plain is left of the name. */
export const SCENE_SLUG_FALLBACK = 'scene';
/** The only kind of file kept. */
const SHOT_EXT = '.jpg';
/** How many `-2`, `-3`… a taken name may try before the look is dropped. */
const MAX_NAME_TRIES = 50;
/** The prune runs at start and then once per this many ms. */
export const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;
/** The hour a day is counted from, clear of any daylight-saving jump. */
const MIDDAY = 12;

type ShotLog = (fields: Record<string, unknown>, msg: string) => void;
const warn: ShotLog = (fields, msg) => logger.warn(fields, msg);

export const screenshotsRoot = (dataDir: string): string => join(dataDir, SCREENSHOTS_SUBDIR);

const two = (n: number): string => String(n).padStart(2, '0');
/** The local day of `at`, `YYYY-MM-DD`. */
export function dayName(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
/** The local time of `at`, `HHmmss`. */
export function timeName(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

/**
 * The scene's part of a file name: letters and digits (any script), `-` and `_`; every other run becomes one `-`;
 * trimmed of `-`, capped at SCENE_SLUG_MAX_CHARS. No dot, slash, colon, control or space can survive, so the name can
 * never leave its folder or change its extension.
 */
export function sceneSlug(scene: string): string {
  const plain = String(scene).normalize('NFKC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  const capped = Array.from(plain).slice(0, SCENE_SLUG_MAX_CHARS).join('').replace(/-+$/g, '');
  return capped || SCENE_SLUG_FALLBACK;
}

/** True when `file` sits directly inside `dir` (the last guard before a write). */
export function directlyInside(dir: string, file: string): boolean {
  const rel = relative(dir, file);
  return rel !== '' && !rel.includes(sep) && !rel.includes('/') && rel !== '..' && !rel.startsWith('..');
}

/** Where a look taken at `at` of `scene` goes (try 1 is the plain name, try n adds `-n`). */
export function shotPath(root: string, at: number, scene: string, attempt = 1): string {
  const name = `${timeName(at)}-${sceneSlug(scene)}${attempt > 1 ? `-${attempt}` : ''}${SHOT_EXT}`;
  return join(root, dayName(at), name);
}

const exists = (p: string): Promise<boolean> => lstat(p).then(() => true, () => false);

/** The day folder for `at`, made when missing; null when it, or the root, is not a plain folder (a link, a file). */
async function dayFolder(root: string, at: number): Promise<string | null> {
  const dir = join(root, dayName(at));
  await mkdir(dir, { recursive: true });
  for (const p of [root, dir]) {
    const s = await lstat(p);
    if (!s.isDirectory() || s.isSymbolicLink()) return null;
  }
  return dir;
}

/**
 * Moves the described look at `src` into its day folder and returns where it is now. On any failure the picture is
 * deleted (never left in two places, never left behind) and the failure is logged without the scene's words; null.
 */
export async function keepLook(src: string, root: string, at: number, scene: string, log: ShotLog = warn): Promise<string | null> {
  try {
    const dir = await dayFolder(root, at);
    if (!dir) throw new Error('the day folder is not a plain folder');
    for (let attempt = 1; attempt <= MAX_NAME_TRIES; attempt++) {
      const to = shotPath(root, at, scene, attempt);
      if (dirname(to) !== dir || !directlyInside(dir, to)) throw new Error('the name left its day folder');
      if (await exists(to)) continue;
      await rename(src, to);
      return to;
    }
    throw new Error('every name for this second is taken');
  } catch (err) {
    const removed = await rm(src, { force: true }).then(() => true, () => false);
    log({ err: err instanceof Error ? err.message : String(err), removed, file: basename(src) }, 'a scene look could not be kept and was deleted');
    return null;
  }
}

/** The plain day folders directly inside root (no link, no junction, no file); empty when root is not a plain folder. */
async function dayFolders(root: string): Promise<string[]> {
  try {
    const r = await lstat(root);
    if (!r.isDirectory() || r.isSymbolicLink()) return [];
    const names = (await readdir(root)).filter((n) => DAY_FOLDER.test(n));
    const plain: string[] = [];
    for (const n of names) {
      const s = await lstat(join(root, n)).catch(() => null);
      if (s?.isDirectory() && !s.isSymbolicLink()) plain.push(n);
    }
    return plain.sort();
  } catch {
    return [];
  }
}

interface ShotStats { count: number; bytes: number; days: number }

/** How many pictures, how many bytes, how many day folders (links are never followed or counted). */
export async function screenshotStats(root: string): Promise<ShotStats> {
  const days = await dayFolders(root);
  let count = 0, bytes = 0;
  for (const day of days) {
    for (const entry of await readdir(join(root, day), { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile() || !entry.name.endsWith(SHOT_EXT)) continue;
      const s = await stat(join(root, day, entry.name)).catch(() => null);
      if (s) { count++; bytes += s.size; }
    }
  }
  return { count, bytes, days: days.length };
}

/**
 * Keeps the last `keepDays` days (today counted) and removes older day folders whole. Null keeps everything. Only a
 * plain folder named YYYY-MM-DD directly inside root is ever removed; a link or junction is never followed or removed.
 * Returns the names removed.
 */
export async function pruneDays(root: string, keepDays: number | null, now: number, log: ShotLog = warn): Promise<string[]> {
  if (keepDays === null || !Number.isInteger(keepDays) || keepDays < 1) return [];
  // Calendar days, not 24 h steps: a daylight-saving day is 23 or 25 hours long.
  const first = new Date(now);
  first.setHours(MIDDAY, 0, 0, 0);
  first.setDate(first.getDate() - (keepDays - 1));
  const oldestKept = dayName(first.getTime());
  const removed: string[] = [];
  for (const day of await dayFolders(root)) {
    if (day >= oldestKept) continue;
    const path = join(root, day);
    try {
      await rm(path, { recursive: true, force: true });
      removed.push(day);
    } catch (err) {
      log({ err: err instanceof Error ? err.message : String(err), day }, 'a screenshot day folder could not be removed');
    }
  }
  return removed;
}
