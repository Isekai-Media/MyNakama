/**
 * Every path the ui shows, said so it never carries the user's home folder (the 2026-11-18 ruling: paths on
 * screen point at the local Nakama install, never at the user name). The bases are the two folders the daemon already
 * serves: the Nakama folder (`GET /api/knowledge` `root`) and the data folder (`settings.dataDir`). A path under one is
 * said from it ("Nakama folder › nakama-memory.db"); anything else, and anything before a base has loaded, is its
 * last segment only. There is no home base and no `~` form: no folder name is ever guessed.
 */

export const NAKAMA_FOLDER_LABEL = 'Nakama folder';
export const DATA_LABEL = 'Nakama data';
/** A path that is only the home folder, or a file named after the user right in it: no segment of it can be shown. */
export const HOME_LABEL = 'your folder';
/** Between the label and each folder: spaces around it, so a shown path wraps at a separator, never inside a word. */
export const PATH_JOIN = ' › ';

export interface PathBases {
  /** The Nakama folder the companion's notes and the memory file live in (`GET /api/knowledge` `root`). */
  nakamaFolder?: string | null;
  /** Nakama's own data folder (`settings.dataDir`). */
  dataDir?: string | null;
}

const segments = (p: string): string[] => p.split(/[\\/]+/).filter((s) => s !== '');
/** A Windows path (a drive letter, or a backslash): its folders compare without case. */
const isWindows = (p: string): boolean => /^[a-z]:/i.test(p) || p.includes('\\');

/** The path's segments after `base`, or null when it is not under it (or climbs out with `.` or `..`). */
function under(path: string, base: string): string[] | null {
  const p = segments(path);
  const b = segments(base);
  if (b.length === 0 || p.length < b.length) return null;
  if ((path.startsWith('/') || base.startsWith('/')) && !(path.startsWith('/') && base.startsWith('/'))) return null;
  const fold = isWindows(path) || isWindows(base) ? (s: string) => s.toLowerCase() : (s: string) => s;
  for (let i = 0; i < b.length; i++) if (fold(p[i]!) !== fold(b[i]!)) return null;
  const rest = p.slice(b.length);
  return rest.some((s) => s === '.' || s === '..') ? null : rest;
}

/** The user name when `path` sits right at a home folder (`C:\Users\<name>`, `/home/<name>`, `/Users/<name>`) or one
 *  level in it, so its last segment could be or carry the name; else null. */
function homeName(path: string): string | null {
  const s = segments(path);
  const at = /^[a-z]:$/i.test(s[0] ?? '') ? 1 : 0;
  if (!/^(users|home)$/i.test(s[at] ?? '')) return null;
  const name = s[at + 1];
  return name && s.length <= at + 3 ? name : null;
}

/**
 * A folder as a header says where something is kept ("Documents › Nakama", "D: › Stream › Notes"): its own segments,
 * so the person can check it is the place they chose. Under a home folder it starts AFTER the user's folder, so the
 * name is never shown; the home folder itself is "your folder".
 */
export function displayPlace(path: string): string {
  const s = segments(path);
  const at = /^[a-z]:$/i.test(s[0] ?? '') ? 1 : 0;
  if (/^(users|home)$/i.test(s[at] ?? '') && s[at + 1]) {
    const rest = s.slice(at + 2);
    return rest.length ? rest.join(PATH_JOIN) : HOME_LABEL;
  }
  return s.join(PATH_JOIN);
}

/** A path as the ui shows it: from the deepest base that holds it, else its last segment. Never the home folder. */
export function displayPath(path: string, bases: PathBases): string {
  const candidates = ([[NAKAMA_FOLDER_LABEL, bases.nakamaFolder], [DATA_LABEL, bases.dataDir]] as const)
    .flatMap(([label, base]) => {
      const rest = base ? under(path, base) : null;
      return rest ? [{ label, rest, depth: segments(base!).length }] : [];
    })
    .sort((a, b) => b.depth - a.depth);
  const best = candidates[0];
  if (best) return [best.label, ...best.rest].join(PATH_JOIN);
  const last = segments(path).at(-1) ?? '';
  const name = homeName(path);
  if (name && (last === name || last.toLowerCase().includes(name.toLowerCase()))) return HOME_LABEL;
  return last;
}
