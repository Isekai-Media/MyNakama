/**
 * Reading a companion folder's own files from the library: its manifest and the index (JSON) and its model's size.
 * Only a plain path inside the companions folder is read (`isCompanionRel`); a symlink or junction leading out of it
 * is refused. Since port S10, Part A, a prop folder is not read here: the old species package is out of the list.
 */
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { COMPANIONS_DIR, isCompanionRel, libraryRoot } from '../library.js';

export interface PackageFiles {
  /** A JSON file at a library path, or null when it is missing, unreadable or not JSON. */
  json(rel: string): Promise<unknown>;
  /** A file's size in bytes, or null when it is missing. */
  size(rel: string): Promise<number | null>;
}

/** A card is small; anything bigger is not one. */
const MAX_JSON_BYTES = 2 * 1024 * 1024;

function inside(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function libraryPackageFiles(root: () => string = libraryRoot): PackageFiles {
  const resolve = async (rel: string): Promise<string | null> => {
    if (!isCompanionRel(rel)) return null;
    try {
      const base = await realpath(root());
      const file = await realpath(join(base, ...rel.split('/')));
      // A companion's file really sits under the companions folder: a link from it into another part of the library is refused too.
      return inside(await realpath(join(base, COMPANIONS_DIR)), file) ? file : null;
    } catch {
      return null;
    }
  };
  return {
    async json(rel) {
      const file = await resolve(rel);
      if (!file) return null;
      try {
        if ((await stat(file)).size > MAX_JSON_BYTES) return null;
        return JSON.parse(await readFile(file, 'utf8')) as unknown;
      } catch {
        return null;
      }
    },
    async size(rel) {
      const file = await resolve(rel);
      if (!file) return null;
      try {
        const info = await stat(file);
        return info.isFile() ? info.size : null;
      } catch {
        return null;
      }
    },
  };
}
