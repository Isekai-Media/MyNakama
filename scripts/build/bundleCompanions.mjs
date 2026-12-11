// The desktop payload's companions, each with its model. A companion package (`library/props/<id>/`, `prop.json` with
// `category: "companion"`) keeps its built model `prop.glb` out of git (it is rebuilt from the package's receipts), so
// the bundle's `git ls-files -- library` never lists it. Without this step every payload, the installer's included, shipped
// the companion's card without its model, and the app showed an endless loading spinner (2026-11-02, NAK-LOAD-001).
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** The code the daemon and the bundle share for a companion package without its model. */
export const MISSING_MODEL_CODE = 'NAK-LOAD-001';
const PROPS_DIR = 'library/props';
const MODEL_FILE = 'prop.glb';
const COMPANION_CATEGORY = 'companion';

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function isCompanion(dir) {
  try {
    const meta = JSON.parse(await readFile(join(dir, 'prop.json'), 'utf8'));
    return meta !== null && typeof meta === 'object' && meta.category === COMPANION_CATEGORY;
  } catch {
    return false;
  }
}

/**
 * The repo-relative model files the bundle must copy beyond the tracked ones: each companion's `prop.glb` that git does
 * not list. Throws one error naming every companion package that has no model on disk, so a payload never ships a
 * companion it cannot draw.
 * @param {string} root the repo root
 * @param {readonly string[]} tracked the tracked files (`git ls-files`, forward slashes)
 * @returns {Promise<string[]>}
 */
export async function companionModels(root, tracked) {
  const listed = new Set(tracked);
  let entries;
  try {
    entries = await readdir(join(root, ...PROPS_DIR.split('/')), { withFileTypes: true });
  } catch {
    return [];
  }
  const copy = [];
  const missing = [];
  for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = `${PROPS_DIR}/${entry.name}/${MODEL_FILE}`;
    const dir = join(root, PROPS_DIR, entry.name);
    if (listed.has(rel) || !(await isCompanion(dir))) continue;
    if (await isFile(join(root, rel))) copy.push(rel);
    else missing.push(`${MISSING_MODEL_CODE} companion ${entry.name} has no model file (${rel})`);
  }
  if (missing.length > 0) {
    throw new Error(`The desktop payload would ship a companion it cannot draw. ${missing.join('; ')}. Build the model from the package's receipts, then bundle again.`);
  }
  return copy;
}

// Authoring-only types under the library: Blender source and its `.blend1` backups. Nothing at runtime opens one (the
// daemon's library picks .glb/.gltf/.hdr/.exr/images/.json by extension), yet the bundle copied all 52
// tracked ones, 6.6 MB, into every installer (2026-12-07). They stay in the repo and leave the payload.
const AUTHORING_ONLY = /\.blend\d*$/i;

/**
 * Whether a tracked library file (`git ls-files -- library`, forward slashes) goes into the desktop payload.
 * @param {string} path
 * @returns {boolean}
 */
export function shipsLibraryFile(path) {
  return !AUTHORING_ONLY.test(path);
}
