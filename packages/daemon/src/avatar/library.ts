import { existsSync, realpathSync, type Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { PropPackage } from './species/catalog.js';

/**
 * The asset library: the one place Nakama discovers companions, 3D worlds and props. Since 2026-12-07 it
 * holds no humanoid model and no humanoid clip.
 *
 * LAYOUT (under the resolved library root; the repo's `library/` folder is the shipped copy):
 *   <root>/companions/index.json                   every companion the picker lists
 *   <root>/companions/<family>/family.json         the family's skeleton
 *   <root>/companions/<family>/<id>/companion.json a companion's manifest, beside its model/, clips/ and face/
 *                                                  (filled by scripts/companion/import-companion.mjs, never by hand: from the
 *                                                  authoring pipeline's folder, or its .companion.zip with --package; a same-id
 *                                                  import replaces the companion whole, and a class's family.json
 *                                                  only grows)
 *   <root>/worlds/<id>/world.glb + scene.json       the 3D scenes for "Scene/Break mode"
 *   <root>/props/<id>/prop.glb + prop.json          interactable props: the shipped library carries none since
 *                                                  2026-12-09 (props ride in the companion's own clips until V2); with no
 *                                                  props/ folder the prop lists are empty, never a throw
 *    *   <root>/voices/<id>/pack.json                    imported voice packs
 *   (no atmospheres/ since the V1 library cut, 2026-12-10: lighting is the built-in presets and a world's own tintKeys)
 *
 * THE USER ROOT (written down for a later import; nothing reads it yet): `~/.nakama/library`, with the same sub
 * folders. When both roots hold the same id, the shipped copy wins on an id clash.
 *
 * ROOT RESOLUTION (first match wins):
 *   1. $NAKAMA_LIBRARY (explicit override; the installed app sets it to the payload's `library/`)
 *   2. a repo-local ./library found by walking up from cwd (dev convenience)
 *   3. ~/.nakama/library
 */

/**
 * A 3D scene the avatar inhabits. Authored as `worlds/<id>/world.glb` with a
 * `scene.json` (nav bounds, spawn, points-of-interest, sky/camera).
 */
interface WorldInfo {
  id: string;
  name: string;
  /** posix rel to the geometry (worlds/<id>/world.glb), or '' if metadata-only. */
  rel: string;
  sky: 'transparent' | 'skybox' | 'color';
  tier: 'lite' | 'ultra';
  thumbRel?: string;
  /** the full scene.json (nav bounds, spawn, pointsOfInterest, camera…). */
  meta: Record<string, unknown>;
}

/** An interactable object with named anchors (seat/surface/hold…) the avatar uses. */
interface PropInfo {
  id: string;
  name: string;
  rel: string; // props/<id>/prop.glb
  category?: string;
  /** interaction anchors from prop.json (id/type/pos/facing/clip). */
  anchors: Array<Record<string, unknown>>;
  thumbRel?: string;
  meta: Record<string, unknown>;
}

const WORLD_EXT = new Set(['.glb', '.gltf']);

function walkUpForLibrary(start: string): string | null {
  let dir = start;
  for (let i = 0; i < 7; i++) {
    const candidate = join(dir, 'library');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Resolve the active library root (see file header for the precedence rules). */
export function libraryRoot(): string {
  const env = process.env.NAKAMA_LIBRARY?.trim();
  if (env) return resolve(env);
  const dev = walkUpForLibrary(process.cwd());
  if (dev) return dev;
  return join(homedir(), '.nakama', 'library');
}

/** Read + parse a JSON sidecar; returns {} on missing/invalid. */
async function readJson(path: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v ? v : fallback;
}

/** List immediate `<root>/<category>/<id>/` folders with their file names. */
async function listAssetDirs(
  category: string,
): Promise<Array<{ id: string; dir: string; files: string[] }>> {
  const root = join(libraryRoot(), category);
  let dirents: Dirent[];
  try {
    dirents = (await readdir(root, { withFileTypes: true })) as Dirent[];
  } catch {
    return [];
  }
  const out: Array<{ id: string; dir: string; files: string[] }> = [];
  for (const d of dirents) {
    if (!d.isDirectory()) continue;
    const dir = join(root, d.name);
    const files = await readdir(dir).catch(() => [] as string[]);
    out.push({ id: d.name, dir, files });
  }
  return out;
}


/** Discover 3D world scenes under worlds/<id>/ (geometry + scene.json metadata). */
export async function listWorlds(): Promise<WorldInfo[]> {
  const out: WorldInfo[] = [];
  for (const a of await listAssetDirs('worlds')) {
    const glb =
      a.files.find((f) => f === 'world.glb') ??
      a.files.find((f) => WORLD_EXT.has(extname(f).toLowerCase()));
    const meta = await readJson(join(a.dir, 'scene.json'));
    const skyRaw = str(meta.sky, 'transparent');
    const sky = (['transparent', 'skybox', 'color'].includes(skyRaw)
      ? skyRaw
      : 'transparent') as WorldInfo['sky'];
    out.push({
      id: a.id,
      name: str(meta.name, a.id),
      rel: glb ? `worlds/${a.id}/${glb}` : '',
      sky,
      tier: meta.tier === 'ultra' ? 'ultra' : 'lite',
      thumbRel: a.files.includes('thumb.png') ? `worlds/${a.id}/thumb.png` : undefined,
      meta,
    });
  }
  out.sort((x, y) => x.name.localeCompare(y.name));
  return out;
}

/** Discover interactable props under props/<id>/ (geometry + prop.json anchors). */
/** A prop folder's model: prop.glb, else its first glTF file. */
const propModel = (files: readonly string[]): string | undefined =>
  files.find((f) => f === 'prop.glb') ?? files.find((f) => WORLD_EXT.has(extname(f).toLowerCase()));

/** Every prop folder with its prop.json, model or not: the boot's check for companion packages without a model (NAK-LOAD-001). */
export async function listPropPackages(): Promise<PropPackage[]> {
  const out: PropPackage[] = [];
  for (const a of await listAssetDirs('props')) {
    out.push({ id: a.id, hasModel: propModel(a.files) !== undefined, meta: await readJson(join(a.dir, 'prop.json')) });
  }
  return out;
}

export async function listProps(): Promise<PropInfo[]> {
  const out: PropInfo[] = [];
  for (const a of await listAssetDirs('props')) {
    const glb = propModel(a.files);
    if (!glb) continue;
    const meta = await readJson(join(a.dir, 'prop.json'));
    out.push({
      id: a.id,
      name: str(meta.name, a.id),
      rel: `props/${a.id}/${glb}`,
      category: typeof meta.category === 'string' ? meta.category : undefined,
      anchors: Array.isArray(meta.anchors) ? (meta.anchors as Array<Record<string, unknown>>) : [],
      thumbRel: a.files.includes('thumb.png') ? `props/${a.id}/thumb.png` : undefined,
      meta,
    });
  }
  out.sort((x, y) => x.name.localeCompare(y.name));
  return out;
}

/**
 * Resolve a library-relative path to an absolute one, refusing any path that
 * escapes the library root (path-traversal guard). Returns null if outside.
 */
export function resolveInLibrary(rel: string): string | null {
  const root = libraryRoot();
  const target = resolve(root, rel);
  if (target !== root && !target.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
  return companionPathRefused(root, rel, target) ? null : target;
}

/** The library folder that holds one folder per companion family, and one per companion inside it. */
export const COMPANIONS_DIR = 'companions';
/** A family or companion folder name, as the authoring pipeline writes them (`ground-quadruped`, `fox`). */
const COMPANION_NAME = '[a-z0-9][a-z0-9_-]*';
/** The three shapes a companion path has: the index, a family's skeleton file, a file of one companion. */
const COMPANION_REL = new RegExp(
  `^${COMPANIONS_DIR}/(?:index\\.json|${COMPANION_NAME}/(?:family\\.json|${COMPANION_NAME}/[^\\\\:\\x00-\\x1f]+))$`, 'i');

/**
 * A library path into a companion folder, written plainly: `companions/index.json`, `companions/<family>/family.json`
 * or `companions/<family>/<id>/<file>`, forward slashes only, with no empty, `.` or `..` part, no drive letter or
 * stream (`:`), and no control character.
 */
export function isCompanionRel(rel: string): boolean {
  return COMPANION_REL.test(rel) && !rel.split('/').some((part) => !part || part === '.' || part === '..');
}

/** `file` is `dir` itself or something under it. */
function within(dir: string, file: string): boolean {
  const rel = relative(dir, file);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Where a path really is: its own real location, or, when nothing is there yet, the real location of the nearest
 * folder above it that exists (so a missing file under a link is still judged by where the link leads). A failure
 * other than "not there" is the caller's to refuse.
 */
function realOfNearest(path: string): string {
  for (let at = path; ; ) {
    try {
      return realpathSync(at);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const above = dirname(at);
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || above === at) throw err;
      at = above;
    }
  }
}

/**
 * The stricter rule for the companions folder. A path that lands there, as written or through a link, must be a
 * plain companion path, and what it really names must sit under the library's own companions folder: a junction
 * inside a companion never leads out, and a link elsewhere is no second door in. Every other library path is
 * judged as before.
 */
function companionPathRefused(root: string, rel: string, target: string): boolean {
  const zone = join(root, COMPANIONS_DIR);
  try {
    const real = realOfNearest(target);
    // With no companions folder on disk nothing can really be in it; only the path as written can name it.
    const realZone = existsSync(zone) ? realpathSync(zone) : null;
    const reallyThere = realZone !== null && within(realZone, real);
    if (!within(zone, target) && !reallyThere) return false;
    return !isCompanionRel(rel) || !reallyThere;
  } catch {
    return true;
  }
}
