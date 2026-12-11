// node scripts/companion/import-companion.mjs <family>/<id> --source <dir> [--out <dir>]
// node scripts/companion/import-companion.mjs --package <file>.companion.zip [--out <dir>]
//
// Copies ONE companion from a companion source into Nakama's library: library/companions/<family>/<id>/. The source is
// a folder that holds `companions/<family>/<id>/`, named with --source or NAKAMA_COMPANION_SOURCE (there is no default).
// It is only read; Nakama is the one that writes (the wall between the two). Only the runtime files the companion's
// manifest (companion.json, manifest 2) names are copied: the manifest itself, its default model, every clip, the face
// atlas, and the family's skeleton file. Nothing else in the source folder comes across (no .blend, no full-detail
// original, no shots), because nothing else is named by those keys.
//
// One file comes from outside the companion's folder: the shared obstacle stage the manifest names
// (`obstacles.stage`, a .json file in the source root's `stage` folder, the same for every companion). It lands at the
// same place under the target, library/companions/stage/<file>. A manifest that names none brings none.
//
// Every file is checked before anything is written: it is a plain file under the source's companion folder (no `..`, no
// absolute path, no drive letter, no link), it is what its name says (a .glb is a binary glTF, a .png a PNG), and
// the default model is exactly the size the manifest states. Of the .json files only three are parsed: the manifest,
// the family file and the obstacle stage. Any other .json the manifest names has no check of its content and is
// copied as its bytes. Each copy is then checked against the bytes read.
//
// Before anything is written, every place the import will replace is checked to be what it looks like: the class
// folder, the companion folder and everything in it, the family file, the obstacle stage, its folder and the index
// must each be a plain folder or file of the companions folder, never a link, a junction or another reparse point
// (one aimed at a sibling companion would make the replace act on the sibling). Any such alias is refused.
//
// A class's family file is shared by every companion of the class, so it only grows. A family file that holds every
// joint the installed one holds (with the same parent), the rest of it the same, replaces it; one the installed file
// already holds is left as installed; any other is refused, and nothing is written.
//
// The import is all or nothing. The whole replacement (the companion folder, the family file, the obstacle stage and
// the index) is first written into a staging folder inside the companions folder (`.import-*`, the same disk, so a
// move is one rename), and checked there. Then it is committed one rename at a time: each installed item is moved
// aside into the staging folder, and its replacement moved into place, the companion first and the index LAST. A
// failure at any step moves every item back, so the previous install is left byte for byte as it was. The staging
// folder, with the old items in it, is deleted once the commit is whole. An index that cannot be read as one is
// refused, never replaced.
//
// A companion imported again (the same <family>/<id>) is therefore replaced whole: the new folder holds only what the
// new manifest names, and `removed` lists the old folder's files it does not (the old set's clips). Nothing outside
// the companion's own folder is removed.
//
// `--package` imports a companion package (a .companion.zip) rather than a folder: companion-package.mjs checks the zip
// against its own list and lays it out as a source in a temp folder (family.json one folder up, the manifest's
// skeleton.family written as ../family.json, the set's clips beside the manifest), this importer reads that folder
// as above, and the temp folder is deleted.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MAX_PACKAGE_BYTES, PackageRefused, stagePackage } from './companion-package.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The environment variable that names the source when `--source` is not given. There is no default source. */
const SOURCE_ENV = 'NAKAMA_COMPANION_SOURCE';
const DEFAULT_OUT = join(REPO_ROOT, 'library', 'companions');

const COMPANIONS_DIR = 'companions';
const MANIFEST_FILE = 'companion.json';
const FAMILY_FILE = 'family.json';
const INDEX_FILE = 'index.json';
/** The staging folder's name starts so, inside the companions folder: the replacement is built there, then committed. */
const STAGING_PREFIX = '.import-';
/** The longest companion name the index holds; the picker shows it on one line. */
const MAX_NAME_CHARS = 80;
/** The one way a manifest names its family's skeleton file: one folder up. */
const FAMILY_REF = `../${FAMILY_FILE}`;
/** The folder of what companions share on a stage: at the source's root, and under the target beside the families. */
const STAGE_DIR = 'stage';
const STAGE_TYPE = '.json';
const STAGE_WHAT = 'the obstacle stage';
const MANIFEST_VERSION = 2;
/** A manifest is small; anything bigger is not one. */
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
/** A family or companion folder name, as a source names them (`ground-quadruped`, `fox`). */
const NAME = /^[a-z0-9][a-z0-9_-]*$/i;
/** One part of a file path inside a companion folder. */
const PART = /^[a-z0-9][a-z0-9._-]*$/i;
/** The runtime file types, each with the bytes such a file starts with (null: text, with no such bytes to check). */
const RUNTIME_TYPES = {
  '.glb': Buffer.from('glTF'),
  '.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  '.json': null,
};
const INDEX_NOTE = 'Every companion the picker lists, one folder each: companions/<family>/<companion>/companion.json. Written by scripts/companion/import-companion.mjs from a companion source; never edited by hand.';

/**
 * The base set's two clip labels (contracts/companion.ts `CLIP_SETS`, `CLIP_ROLES`; this script cannot import a .ts
 * module, so the lists are held twice and a ui test pins one to the other). The five Tasks names share `set` with the
 * energy rows. A word outside them is no label: the engine reads it as absent, and the import reports it
 * (`labelWords`) rather than refusing the companion.
 */
export const CLIP_SETS = ['idle', 'calm', 'lively', 'hyper', 'flying', 'special', 'working', 'presenting', 'waiting', 'done', 'failed'];
export const CLIP_ROLES = ['idle', 'locomotion', 'one-shot', 'dance', 'transition'];

/** A refusal: the import stops and nothing is written. */
export class ImportRefused extends Error {}
const refuse = (why) => { throw new ImportRefused(why); };

function within(dir, file) {
  const rel = relative(dir, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** A path inside a companion folder as the manifest writes it: plain parts, forward slashes, a runtime file type. */
function plainFile(rel, what) {
  if (typeof rel !== 'string' || rel.length === 0) refuse(`${what}: the manifest names no file`);
  const parts = rel.split('/');
  if (!parts.every((part) => PART.test(part) && !part.endsWith('.'))) refuse(`${what}: "${rel}" is not a plain path inside the companion folder`);
  const type = rel.slice(rel.lastIndexOf('.')).toLowerCase();
  if (!Object.hasOwn(RUNTIME_TYPES, type)) refuse(`${what}: "${rel}" is not a runtime file (${Object.keys(RUNTIME_TYPES).join(', ')})`);
  return parts;
}

/**
 * The manifest's labels, checked before anything is written. `canFly` must be true or false and say what
 * `locomotion.flight` says (flight wins; the engine refuses a disagreement too). Returns every `set` or `role` word
 * outside the base set's lists, as "clip <name>: <key> <word>", for the result to report.
 */
function labelWords(manifest) {
  if (manifest.canFly !== undefined) {
    if (typeof manifest.canFly !== 'boolean') refuse("the manifest's canFly is not true or false");
    const flies = manifest.locomotion?.flight !== false && manifest.locomotion?.flight !== undefined;
    if (manifest.canFly !== flies) refuse(`the manifest's canFly is ${manifest.canFly}, but locomotion.flight says it ${flies ? 'flies' : 'does not fly'}`);
  }
  const words = [];
  for (const clip of Array.isArray(manifest.clips) ? manifest.clips : []) {
    for (const [key, list] of [['set', CLIP_SETS], ['role', CLIP_ROLES]]) {
      const word = clip?.[key];
      if (word !== undefined && !list.includes(word)) words.push(`clip ${String(clip?.name)}: ${key} ${JSON.stringify(word)}`);
    }
  }
  return words;
}

/**
 * The files the manifest names beside itself, in the order they are copied: [what, path inside the companion folder,
 * stated bytes]. The manifest is not among them, even when a key names it: it is written after all of these.
 */
function listed(manifest) {
  const files = [];
  const model = manifest.model;
  if (model === null || typeof model !== 'object') refuse('the manifest has no model');
  if (!Number.isInteger(model.bytes) || model.bytes <= 0) refuse('the manifest states no size for its model (model.bytes)');
  files.push(['the model', model.file, model.bytes]);
  if (!Array.isArray(manifest.clips) || manifest.clips.length === 0) refuse('the manifest lists no clips');
  for (const clip of manifest.clips) files.push([`clip ${String(clip?.name)}`, clip?.file, undefined]);
  const atlas = manifest.face?.atlas?.file;
  if (atlas !== undefined) files.push(['the face atlas', atlas, undefined]);
  const seen = new Set([MANIFEST_FILE]);
  return files.filter(([what, rel]) => {
    plainFile(rel, what);
    const key = rel.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The shared obstacle stage a manifest names (`obstacles.stage`), as its path parts under the source's root; null when
 * it names none. Only a .json file directly in the `stage` folder: any other path could name a companion's own files.
 */
function stageFile(manifest) {
  const rel = manifest.obstacles?.stage;
  if (rel === undefined) return null;
  const parts = plainFile(rel, STAGE_WHAT);
  if (parts.length !== 2 || parts[0] !== STAGE_DIR || !parts[1].toLowerCase().endsWith(STAGE_TYPE)) {
    refuse(`${STAGE_WHAT}: "${rel}" is not a ${STAGE_TYPE} file in the source's ${STAGE_DIR} folder`);
  }
  return parts;
}

/** A source file's bytes, read only: a plain file, no link, really under `home`, and what its name says it is. */
async function readSource(home, parts, what) {
  const file = join(home, ...parts);
  let info;
  try {
    info = await lstat(file);
  } catch {
    refuse(`${what}: ${parts.join('/')} is not in the source`);
  }
  if (!info.isFile()) refuse(`${what}: ${parts.join('/')} is not a plain file`);
  if (!within(home, await realpath(file))) refuse(`${what}: ${parts.join('/')} leads outside the source's folder`);
  const bytes = await readFile(file);
  const rel = parts.join('/');
  const magic = RUNTIME_TYPES[rel.slice(rel.lastIndexOf('.')).toLowerCase()];
  if (magic && !bytes.subarray(0, magic.length).equals(magic)) refuse(`${what}: ${rel} is not the kind of file its name says`);
  return bytes;
}

/** An installed item's name under the companions folder, as the messages say it. */
const shown = (root, path) => relative(root, path).replace(/\\/g, '/');

/**
 * Whether an installed item is there (false when it is not), refusing one that is not what it looks like: a link, a
 * junction, or another reparse point that resolves anywhere but itself, or a file where a folder belongs (or back).
 * Called before anything is written, on every place the import replaces.
 */
async function installed(root, path, kind) {
  let info;
  try {
    info = await lstat(path);
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
  const alias = `${shown(root, path)} is a link (a junction or another reparse point) and leads outside its own place`;
  if (info.isSymbolicLink()) refuse(alias);
  if (relative(path, await realpath(path)) !== '') refuse(alias);
  if (kind === 'folder' ? !info.isDirectory() : !info.isFile()) refuse(`${shown(root, path)} is not a plain ${kind}`);
  return true;
}

/** Every file under an installed folder, as forward-slash paths; every item in it is checked by `installed`. */
async function installedFiles(root, dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    const isFolder = (await lstat(path)).isDirectory();
    await installed(root, path, isFolder ? 'folder' : 'file');
    if (isFolder) out.push(...(await installedFiles(root, path)).map((rel) => `${name}/${rel}`));
    else out.push(name);
  }
  return out.sort();
}

/** Writes one file into the staging folder (a new file only) and checks the copy against the bytes read. */
async function writeStaged(staging, file, bytes) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes, { flag: 'wx' });
  const copy = await readFile(file);
  if (copy.length !== bytes.length || !copy.equals(bytes)) refuse(`${shown(staging, file)} was not copied whole (${copy.length} of ${bytes.length} bytes)`);
}

const exists = (path) => lstat(path).then(() => true, (err) => { if (err?.code === 'ENOENT') return false; throw err; });

/** A failure the commit could not undo: the staging folder holds what is left of the previous install, so it stays. */
class CommitStuck extends Error {}

/**
 * Commits the staged items, one rename each: the installed item (when there is one) moved aside into the staging
 * folder, then its replacement moved into place. A failure at any step undoes every step taken, in reverse, so the
 * previous install is left as it was. `onStep` is called before each step with what it does (the tests' fault point).
 * @param {string} staging
 * @param {Array<{ target: string, staged: string }>} items in commit order
 * @param {(step: string) => unknown} onStep
 */
async function commit(staging, items, onStep) {
  const aside = join(staging, 'previous');
  await mkdir(aside);
  const undo = [];
  try {
    for (const [n, { target, staged }] of items.entries()) {
      const parent = dirname(target);
      if (!(await exists(parent))) {
        await onStep(`make the folder ${parent}`);
        await mkdir(parent);
        undo.push(() => rmdir(parent));
      }
      if (await exists(target)) {
        const old = join(aside, String(n));
        await onStep(`move aside ${target}`);
        await rename(target, old);
        undo.push(() => rename(old, target));
      }
      await onStep(`move into place ${target}`);
      await rename(staged, target);
      undo.push(() => rename(target, staged));
    }
  } catch (err) {
    const stuck = [];
    for (const step of undo.reverse()) await step().catch((e) => stuck.push(e));
    if (stuck.length > 0) throw new CommitStuck(`the import failed (${err?.message ?? err}) and ${stuck.length} of its steps could not be undone: the previous install's items are kept in ${aside}`);
    throw err;
  }
}

/** The index with `entry` in it, as its bytes. */
function indexBytes(before, entry) {
  const companions = [...before.filter((c) => c.path !== entry.path), entry].sort((a, b) => a.path.localeCompare(b.path));
  return Buffer.from(`${JSON.stringify({ note: INDEX_NOTE, companions }, null, 1)}\n`);
}

/**
 * The companions the index lists now. No index yet is an empty list. An index that cannot be read as one is refused:
 * writing a new one over it would drop every companion it listed.
 */
async function indexed(root) {
  const file = join(root, INDEX_FILE);
  let text;
  try {
    // A link is never read or replaced: the index is a plain file of this folder.
    if ((await lstat(file)).isSymbolicLink()) refuse(`${INDEX_FILE} is a link`);
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
  let old;
  try {
    old = JSON.parse(text);
  } catch {
    refuse(`${INDEX_FILE} is not JSON; fix or delete it`);
  }
  if (!Array.isArray(old?.companions)) refuse(`${INDEX_FILE} has no companions list; fix or delete it`);
  if (!old.companions.every((c) => c && typeof c.path === 'string' && typeof c.name === 'string')) {
    refuse(`${INDEX_FILE} lists a companion with no name or no path; fix or delete it`);
  }
  return old.companions;
}

/** A family file's joints as name → parent; null when it lists none in that shape. */
function jointsOf(familyJson) {
  if (!Array.isArray(familyJson?.joints)) return null;
  const out = new Map();
  for (const j of familyJson.joints) {
    if (typeof j?.name !== 'string' || out.has(j.name)) return null;
    out.set(j.name, j.parent ?? null);
  }
  return out;
}
/** Everything in a family file but its joint list and its notes, to compare two files of one family. */
const familyRest = (familyJson) => JSON.stringify(Object.fromEntries(Object.entries(familyJson).filter(([k]) => k !== 'joints' && !/note$/i.test(k)).sort(([a], [b]) => a.localeCompare(b))));
/** `big` holds every joint `small` holds, each under the same parent. */
const holds = (big, small) => [...small].every(([name, parent]) => big.has(name) && big.get(name) === parent);

/**
 * What to do with the family file: 'write' it (none installed, or it grows the installed one), or 'keep' the installed
 * one (it already holds this one). Two files neither of which holds the other are refused: the class has one skeleton.
 */
async function familyStep(root, family, incoming) {
  const file = join(root, family, FAMILY_FILE);
  let text;
  try {
    if ((await lstat(file)).isSymbolicLink()) refuse(`the installed ${family}/${FAMILY_FILE} is a link`);
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return 'write';
    throw err;
  }
  let installed;
  try {
    installed = JSON.parse(text);
  } catch {
    refuse(`the installed ${family}/${FAMILY_FILE} is not JSON; fix or delete it`);
  }
  const have = jointsOf(installed), next = jointsOf(incoming);
  if (!have || !next) refuse(`the installed or the incoming ${family}/${FAMILY_FILE} lists no joints by name`);
  if (familyRest(installed) !== familyRest(incoming)) refuse(`the incoming ${family}/${FAMILY_FILE} differs from the installed one beyond its joints; a class has one family file`);
  if (holds(next, have)) return 'write';
  if (holds(have, next)) return 'keep';
  refuse(`the incoming ${family}/${FAMILY_FILE} and the installed one each have joints the other lacks; a class has one skeleton`);
}

/**
 * Imports one companion.
 * @param {{ ref: string, source?: string, out?: string, onCommitStep?: (step: string) => unknown }} options `ref` is
 *   `<family>/<id>`; `source` is the source's root (the folder that holds `companions/`),
 *   from `NAKAMA_COMPANION_SOURCE` when not given and refused when neither names one; `out` is Nakama's companions
 *   folder; `onCommitStep` is called before each step of the commit (the tests' fault point: a throw there is a
 *   failure midway through the commit).
 * @returns {Promise<{ family: string, id: string, name: string, familyFile: 'written' | 'kept', files: Array<{ rel: string, bytes: number, sha256: string, stated?: number }>, removed: string[] }>}
 *   `files` are target paths under `out`; `familyFile` says whether the family file was written or the installed one
 *   (which already holds it) kept; `removed` are the files that were in the companion's target folder (an earlier
 *   import of it) that the new manifest does not name, now removed.
 */
export async function importCompanion({ ref, source = process.env[SOURCE_ENV]?.trim() || undefined, out = DEFAULT_OUT, onCommitStep = () => {} }) {
  const [family, id, ...rest] = String(ref ?? '').split('/');
  if (rest.length > 0 || !NAME.test(family ?? '') || !NAME.test(id ?? '')) refuse(`"${ref}" is not <family>/<id> (plain folder names)`);
  if (family.toLowerCase() === STAGE_DIR) refuse(`"${family}" is the shared stage folder, not a family`);

  if (typeof source !== 'string' || source.trim() === '') {
    refuse(`no source named: pass --source <dir> or set ${SOURCE_ENV}, the folder that holds ${COMPANIONS_DIR}/${family}/${id}`);
  }
  let sourceCompanions;
  try {
    sourceCompanions = await realpath(join(resolve(source), COMPANIONS_DIR));
  } catch {
    refuse(`no source at ${resolve(source)} (it needs a ${COMPANIONS_DIR} folder; name it with --source or ${SOURCE_ENV})`);
  }
  const familyHome = join(sourceCompanions, family);
  const home = join(familyHome, id);
  let realHome;
  try {
    realHome = await realpath(home);
  } catch {
    refuse(`the source has no companion ${family}/${id}`);
  }
  // Compared without case: a drive letter or a folder may be spelled in another case than the disk holds.
  if (relative(home, realHome) !== '') refuse(`the source's ${family}/${id} is a link to another folder`);

  const manifestBytes = await readSource(home, [MANIFEST_FILE], 'the manifest');
  if (manifestBytes.length > MAX_MANIFEST_BYTES) refuse('the manifest is too big to be one');
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    refuse('the manifest is not JSON');
  }
  if (manifest === null || typeof manifest !== 'object') refuse('the manifest is not an object');
  if (manifest.manifest !== MANIFEST_VERSION) refuse(`the manifest is version ${String(manifest.manifest)}; this importer reads version ${MANIFEST_VERSION}`);
  if (manifest.id !== id || manifest.family !== family) refuse(`the manifest is for ${String(manifest.family)}/${String(manifest.id)}, not ${family}/${id}`);
  if (typeof manifest.name !== 'string' || manifest.name.trim() === '') refuse('the manifest has no name');
  if (manifest.name.length > MAX_NAME_CHARS) refuse(`the manifest's name is ${manifest.name.length} characters; the index holds at most ${MAX_NAME_CHARS}`);
  if (manifest.skeleton?.family !== FAMILY_REF) refuse(`the manifest's skeleton.family must be "${FAMILY_REF}"`);
  const unlabelled = labelWords(manifest);

  // Read and check everything first: a refusal leaves the target untouched.
  const plan = [];
  for (const [what, rel, stated] of listed(manifest)) {
    const bytes = await readSource(home, rel.split('/'), what);
    if (stated !== undefined && bytes.length !== stated) refuse(`${what}: ${rel} is ${bytes.length} bytes in the source and the manifest states ${stated}`);
    plan.push({ rel: `${family}/${id}/${rel}`, bytes, stated });
  }
  const familyBytes = await readSource(familyHome, [FAMILY_FILE], 'the family file');
  let familyJson;
  try {
    familyJson = JSON.parse(familyBytes.toString('utf8'));
  } catch {
    refuse('the family file is not JSON');
  }
  if (familyJson?.family !== family) refuse(`the family file is for ${String(familyJson?.family)}, not ${family}`);
  const familyRel = `${family}/${FAMILY_FILE}`;
  plan.push({ rel: familyRel, bytes: familyBytes });
  const stage = stageFile(manifest);
  if (stage) {
    const stageBytes = await readSource(await realpath(resolve(source)), stage, STAGE_WHAT);
    let stageJson;
    try {
      stageJson = JSON.parse(stageBytes.toString('utf8'));
    } catch { /* judged below */ }
    if (stageJson === null || typeof stageJson !== 'object' || Array.isArray(stageJson)) refuse(`${STAGE_WHAT} is not a JSON object`);
    plan.push({ rel: stage.join('/'), bytes: stageBytes });
  }
  // The manifest goes last: until every file it names is in place, the old manifest still describes the folder.
  plan.push({ rel: `${family}/${id}/${MANIFEST_FILE}`, bytes: manifestBytes });

  const target = resolve(out);
  await mkdir(target, { recursive: true });
  const root = await realpath(target);
  const classHome = join(root, family);
  const companionHome = join(classHome, id);
  const familyTarget = join(classHome, FAMILY_FILE);
  const indexTarget = join(root, INDEX_FILE);
  const stageTarget = stage ? join(root, ...stage) : null;

  // Every place the import replaces is checked before anything is read from it or written: no link, junction or other
  // reparse point anywhere (one aimed at a sibling companion would make the replace act on the sibling).
  if (await installed(root, classHome, 'folder')) await installed(root, companionHome, 'folder');
  const oldFiles = (await exists(companionHome)) ? await installedFiles(root, companionHome) : [];
  await installed(root, familyTarget, 'file');
  await installed(root, indexTarget, 'file');
  if (stageTarget) {
    await installed(root, dirname(stageTarget), 'folder');
    await installed(root, stageTarget, 'file');
  }
  const before = await indexed(root);
  const familyFile = (await familyStep(root, family, familyJson)) === 'keep' ? 'kept' : 'written';
  if (familyFile === 'kept') plan.splice(plan.findIndex((file) => file.rel === familyRel), 1);
  const index = indexBytes(before, { name: manifest.name, path: `${family}/${id}` });
  plan.push({ rel: INDEX_FILE, bytes: index });

  // The whole replacement is staged beside the library, on its disk, then committed one rename per item.
  const staging = await mkdtemp(join(root, STAGING_PREFIX));
  let keepStaging = false;
  try {
    const next = join(staging, 'next');
    const stagedCompanion = join(next, 'companion');
    const stagedAt = (rel) => {
      if (rel === familyRel) return join(next, FAMILY_FILE);
      if (rel === INDEX_FILE) return join(next, INDEX_FILE);
      if (stage && rel === stage.join('/')) return join(next, STAGE_DIR, stage[1]);
      return join(stagedCompanion, ...rel.split('/').slice(2));
    };
    for (const file of plan) await writeStaged(staging, stagedAt(file.rel), file.bytes);
    // The companion first, the index last: the picker names the new companion only once every file it reads is in place.
    const items = [{ target: companionHome, staged: stagedCompanion }];
    if (familyFile === 'written') items.push({ target: familyTarget, staged: stagedAt(familyRel) });
    if (stageTarget) items.push({ target: stageTarget, staged: stagedAt(stage.join('/')) });
    items.push({ target: indexTarget, staged: stagedAt(INDEX_FILE) });
    await commit(staging, items, onCommitStep);
  } catch (err) {
    if (err instanceof CommitStuck) keepStaging = true;
    throw err;
  } finally {
    if (!keepStaging) await rm(staging, { recursive: true, force: true });
  }

  const named = new Set(plan.map((file) => file.rel.toLowerCase()));
  const removed = oldFiles.map((rel) => `${family}/${id}/${rel}`).filter((rel) => !named.has(rel.toLowerCase()));
  return {
    family, id, name: manifest.name, familyFile, removed,
    ...(unlabelled.length ? { labelWords: unlabelled } : {}),
    files: plan.map(({ rel, bytes, stated }) => ({ rel, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...(stated === undefined ? {} : { stated }) })),
  };
}

/** A companion package's file name ends so; anything else is not one. */
const PACKAGE_TYPE = '.companion.zip';
/** A package is read in pieces of this size, so a file that grows while it is read is caught at the limit. */
const READ_CHUNK = 1024 * 1024;

/**
 * A file's bytes, refused before it is read when it is bigger than `max`, and refused as soon as more than `max` bytes
 * have come in (a file that grew after its size was read).
 */
async function readBounded(file, max) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    if (size > max) refuse(`${file} is ${size} bytes; a package is at most ${max}`);
    const chunks = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(READ_CHUNK);
      const { bytesRead } = await handle.read(chunk, 0, READ_CHUNK, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > max) refuse(`${file} grew past ${max} bytes while it was read; a package is at most ${max}`);
      chunks.push(bytesRead === READ_CHUNK ? chunk : chunk.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await handle.close();
  }
}

/**
 * Imports a companion package (a .companion.zip): checked and laid out as a source in a temp folder of its own,
 * imported from there by importCompanion, and the temp folder deleted whatever happens. The zip is only read.
 * A refusal of the zip itself is an ImportRefused like any other.
 * @param {{ zip: string, out?: string }} options
 * @returns {Promise<Awaited<ReturnType<typeof importCompanion>> & { version?: string, set?: string }>}
 */
export async function importPackage({ zip, out = DEFAULT_OUT }) {
  if (typeof zip !== 'string' || !zip.toLowerCase().endsWith(PACKAGE_TYPE)) refuse(`"${String(zip)}" is not a ${PACKAGE_TYPE} file`);
  let info;
  try {
    info = await lstat(zip);
  } catch {
    refuse(`there is no package at ${zip}`);
  }
  if (!info.isFile()) refuse(`${zip} is not a plain file`);
  const bytes = await readBounded(zip, MAX_PACKAGE_BYTES);
  const stage = await mkdtemp(join(tmpdir(), 'nakama-package-'));
  try {
    let staged;
    try {
      staged = await stagePackage(bytes, stage);
    } catch (err) {
      if (err instanceof PackageRefused) refuse(`the package: ${err.message}`);
      throw err;
    }
    const result = await importCompanion({ ref: staged.ref, source: stage, out });
    return { ...result, ...(staged.version ? { version: staged.version } : {}), ...(staged.set ? { set: staged.set } : {}) };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

function options(argv) {
  const out = { ref: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--source' || arg === '--out' || arg === '--package') {
      if (argv[i + 1] === undefined) refuse(`${arg} needs a ${arg === '--package' ? 'file' : 'folder'}`);
      out[arg.slice(2)] = argv[++i];
    } else if (arg.startsWith('-') || out.ref !== undefined) refuse(`unknown argument ${arg}`);
    else out.ref = arg;
  }
  if ((out.ref === undefined) === (out.package === undefined) || (out.package !== undefined && out.source !== undefined)) {
    refuse('usage: node scripts/companion/import-companion.mjs <family>/<id> --source <dir> [--out <dir>], or --package <file>.companion.zip [--out <dir>]');
  }
  return out;
}

async function main() {
  try {
    const opts = options(process.argv.slice(2));
    const result = opts.package !== undefined
      ? await importPackage({ zip: opts.package, ...(opts.out !== undefined ? { out: opts.out } : {}) })
      : await importCompanion(opts);
    for (const file of result.files) {
      console.log(`${String(file.bytes).padStart(10)}  ${file.rel}${file.stated === undefined ? '' : `  (the manifest states ${file.stated})`}`);
    }
    const total = result.files.reduce((sum, file) => sum + file.bytes, 0);
    const set = result.set ? `, set ${result.set}` : '';
    console.log(`${String(total).padStart(10)}  total, ${result.files.length} files: ${result.name} (${result.family}/${result.id}${set})`);
    if (result.familyFile === 'kept') console.log(`the installed ${result.family}/${FAMILY_FILE} already holds this family file; kept`);
    for (const rel of result.removed) console.log(`removed, not named by the new manifest: ${rel}`);
  } catch (err) {
    if (!(err instanceof ImportRefused)) throw err;
    console.error(`import refused: ${err.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
