// A companion package (`<id>-<version>.companion.zip`), read and laid out as the importer reads a source.
//
// The zip is only read, never unpacked in place: every entry is checked (a plain relative path, stored or deflated,
// not encrypted, its CRC and size right), and the package's own list (`nakama-package.json`) must name every entry
// with its size and SHA-256, and every file it names must be in the zip. Then the files are laid out in a fresh
// staging folder the way a source lays a companion out, and the importer reads that folder as its source:
//
//   zip                          staging folder (a source)
//   companion/family.json    →   companions/<class>/family.json          the family file goes one folder up
//   companion/<file>         →   companions/<class>/<id>/<file>          the manifest, model, face
//   set/<file> (not set.json)→   companions/<class>/<id>/<file>          the animation set's clips
//   stage/<file>.json        →   stage/<file>.json                       a shared obstacle stage, when there is one
//
// The manifest's `skeleton.family` is written as `../family.json` (the packer puts `family.json` beside it). A manifest
// that already says `../family.json` (an installed manifest packed again) is taken unchanged; any other value is
// refused. Nothing else in the manifest changes.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';

/** A refusal of the package: nothing is staged or imported. */
export class PackageRefused extends Error {}
const refuse = (why) => { throw new PackageRefused(why); };

const PACKAGE_FILE = 'nakama-package.json';
const PACKAGE_FORMAT = 'nakama-companion-package';
const PACKAGE_FORMAT_VERSION = 1;
const MANIFEST_PATH = 'companion/companion.json';
const FAMILY_PATH = 'companion/family.json';
const SET_FILE = 'set/set.json';
/** How a package names the family file, and how Nakama's install names it. */
const PACKED_FAMILY = 'family.json';
const INSTALLED_FAMILY = '../family.json';
/** A package is a companion of a few tens of megabytes; these bound what one zip may ask of the disk and memory. The
 * package size limit is shared: the importer checks it before it reads the file, and readZip again. */
export const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 4096;
const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;
/** A class or companion id, as a package names them. */
const NAME = /^[a-z0-9][a-z0-9_-]*$/i;
/** One part of a path inside the zip. */
const PART = /^[a-z0-9][a-z0-9._-]*$/i;
const SHA256 = /^[0-9a-f]{64}$/;

const SIG_END = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const END_MIN = 22;
const END_SEARCH = END_MIN + 0xffff;
const STORED = 0;
const DEFLATED = 8;
const FLAG_ENCRYPTED = 0x1;

/** A path in the zip as the packer writes them: plain parts, forward slashes. */
function plainEntry(name) {
  const parts = name.split('/');
  if (!parts.every((part) => PART.test(part) && !part.endsWith('.'))) refuse(`the zip holds "${name}", which is not a plain relative path`);
  return name;
}

/**
 * Every file in a zip, by its path: the central directory read, each entry's bytes inflated and checked against its
 * stated size and CRC. Folders are skipped. A zip64, split, encrypted or otherwise compressed zip is refused.
 * @param {Buffer} zip
 * @returns {Map<string, Buffer>}
 */
export function readZip(zip) {
  if (zip.length > MAX_PACKAGE_BYTES) refuse(`the zip is ${zip.length} bytes; a package is at most ${MAX_PACKAGE_BYTES}`);
  let end = -1;
  for (let at = zip.length - END_MIN; at >= Math.max(0, zip.length - END_SEARCH); at--) {
    if (zip.readUInt32LE(at) === SIG_END) { end = at; break; }
  }
  if (end < 0) refuse('it is not a zip (no end of central directory)');
  const disk = zip.readUInt16LE(end + 4), count = zip.readUInt16LE(end + 10), total = zip.readUInt16LE(end + 8);
  const size = zip.readUInt32LE(end + 12), offset = zip.readUInt32LE(end + 16);
  if (disk !== 0 || count !== total) refuse('the zip is split over several parts');
  if (count === 0xffff || offset === 0xffffffff || size === 0xffffffff) refuse('the zip is a zip64; a package is a plain zip');
  if (count > MAX_ENTRIES) refuse(`the zip holds ${count} entries; a package holds at most ${MAX_ENTRIES}`);
  if (offset + size > end) refuse('the zip\'s central directory runs past its end');

  // The whole central directory is read and judged first (names, methods, the total the zip states it unpacks to),
  // so a zip bomb is refused before a single entry is inflated; then each entry is inflated, bounded by its stated size.
  const entries = [];
  const seen = new Set();
  let unpacked = 0;
  for (let i = 0, at = offset; i < count; i++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== SIG_CENTRAL) refuse('the zip\'s central directory is broken');
    const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), crc = zip.readUInt32LE(at + 16);
    const packed = zip.readUInt32LE(at + 20), length = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28), extraLength = zip.readUInt16LE(at + 30), commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    plainEntry(name);
    const key = name.toLowerCase();
    if (seen.has(key)) refuse(`the zip holds "${name}" twice`);
    seen.add(key);
    if (flags & FLAG_ENCRYPTED) refuse(`"${name}" is encrypted`);
    if (method !== STORED && method !== DEFLATED) refuse(`"${name}" is compressed in a way a package is not (method ${method})`);
    unpacked += length;
    if (unpacked > MAX_UNPACKED_BYTES) refuse(`the zip unpacks to more than ${MAX_UNPACKED_BYTES} bytes`);
    entries.push({ name, method, crc, packed, length, local });
  }
  const files = new Map();
  for (const { name, method, crc, packed, length, local } of entries) {
    if (local + 30 > offset || zip.readUInt32LE(local) !== SIG_LOCAL) refuse(`"${name}" has no local header`);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    if (start + packed > offset) refuse(`"${name}" runs past the zip's files`);
    const raw = zip.subarray(start, start + packed);
    let bytes;
    try {
      bytes = method === STORED ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: Math.max(1, length) });
    } catch {
      refuse(`"${name}" does not inflate`);
    }
    if (bytes.length !== length) refuse(`"${name}" is ${bytes.length} bytes unpacked and the zip states ${length}`);
    if (crc32(bytes) !== crc) refuse(`"${name}" does not match its CRC`);
    files.set(name, bytes);
  }
  return files;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function parsed(bytes, what) {
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* refused below */ }
  return refuse(`${what} is not a JSON object`);
}

/**
 * The package's list checked against the zip: its format, its companion, and every file with its size and SHA-256.
 * @param {Map<string, Buffer>} files
 * @returns {{ id: string, cls: string, version: string | undefined, set: string | undefined }}
 */
function checkPackage(files) {
  const listBytes = files.get(PACKAGE_FILE);
  if (!listBytes) refuse(`the zip has no ${PACKAGE_FILE}; it is not a companion package`);
  const list = parsed(listBytes, PACKAGE_FILE);
  if (list.format !== PACKAGE_FORMAT || list.formatVersion !== PACKAGE_FORMAT_VERSION) {
    refuse(`${PACKAGE_FILE} is ${String(list.format)} ${String(list.formatVersion)}; this importer reads ${PACKAGE_FORMAT} ${PACKAGE_FORMAT_VERSION}`);
  }
  if (list.type !== 'companion') refuse(`the package is a ${String(list.type)}, not a companion`);
  const c = list.companion;
  if (c === null || typeof c !== 'object') refuse(`${PACKAGE_FILE} names no companion`);
  if (!NAME.test(String(c.id ?? '')) || !NAME.test(String(c.class ?? ''))) refuse(`${PACKAGE_FILE} names no plain companion id and class`);
  if (c.manifest !== MANIFEST_PATH) refuse(`${PACKAGE_FILE} names the manifest "${String(c.manifest)}", not ${MANIFEST_PATH}`);
  if (!Array.isArray(list.files)) refuse(`${PACKAGE_FILE} lists no files`);

  const listed = new Set();
  for (const f of list.files) {
    const path = f?.path;
    if (typeof path !== 'string' || path === PACKAGE_FILE) refuse(`${PACKAGE_FILE} lists a file with no path`);
    if (listed.has(path)) refuse(`${PACKAGE_FILE} lists ${path} twice`);
    listed.add(path);
    const bytes = files.get(path);
    if (!bytes) refuse(`${PACKAGE_FILE} lists ${path}, which the zip does not hold`);
    if (bytes.length !== f.bytes) refuse(`${path} is ${bytes.length} bytes and ${PACKAGE_FILE} states ${String(f.bytes)}`);
    if (!SHA256.test(String(f.sha256)) || sha256(bytes) !== f.sha256) refuse(`${path} does not match the SHA-256 ${PACKAGE_FILE} states`);
  }
  for (const path of files.keys()) if (path !== PACKAGE_FILE && !listed.has(path)) refuse(`the zip holds ${path}, which ${PACKAGE_FILE} does not list`);
  if (!files.has(MANIFEST_PATH)) refuse(`the zip has no ${MANIFEST_PATH}`);
  if (!files.has(FAMILY_PATH)) refuse(`the zip has no ${FAMILY_PATH}`);
  return { id: c.id, cls: c.class, version: typeof c.version === 'string' ? c.version : undefined, set: typeof list.animationSet?.version === 'string' ? list.animationSet.version : undefined };
}

/** The manifest as Nakama installs it: `skeleton.family` one folder up. Its id and family must be the package's. */
function installedManifest(bytes, { id, cls }) {
  const manifest = parsed(bytes, 'the manifest');
  if (manifest.id !== id || manifest.family !== cls) refuse(`the manifest is for ${String(manifest.family)}/${String(manifest.id)}; the package is ${cls}/${id}`);
  const at = manifest.skeleton?.family;
  if (at === INSTALLED_FAMILY) return bytes;
  if (at !== PACKED_FAMILY) refuse(`the manifest's skeleton.family is "${String(at)}"; a package names "${PACKED_FAMILY}" (or "${INSTALLED_FAMILY}")`);
  manifest.skeleton = { ...manifest.skeleton, family: INSTALLED_FAMILY };
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * Where each zip file lands in the staging source, as forward-slash paths under it; files that land nowhere (the
 * package list, the set's own list, anything outside companion/, set/ and stage/) are left out.
 * @returns {Map<string, string>} zip path → staging path
 */
export function layout(files, { id, cls }) {
  const home = `companions/${cls}/${id}`;
  const out = new Map();
  const taken = new Map();
  const place = (from, to) => {
    const key = to.toLowerCase();
    if (taken.has(key)) refuse(`${from} and ${taken.get(key)} both land at ${to.slice(home.length + 1)}`);
    taken.set(key, from);
    out.set(from, to);
  };
  for (const path of files.keys()) {
    if (path === FAMILY_PATH) place(path, `companions/${cls}/${PACKED_FAMILY}`);
    else if (path.startsWith('companion/')) place(path, `${home}/${path.slice('companion/'.length)}`);
    else if (path.startsWith('set/') && path !== SET_FILE) place(path, `${home}/${path.slice('set/'.length)}`);
    else if (/^stage\/[^/]+\.json$/i.test(path)) place(path, path);
  }
  return out;
}

/**
 * Lays a package out in `stage` (an empty folder the caller owns and deletes) as a source, and names the companion.
 * @param {Buffer} zip
 * @param {string} stage
 * @returns {Promise<{ ref: string, id: string, cls: string, version?: string, set?: string }>}
 */
export async function stagePackage(zip, stage) {
  const files = readZip(zip);
  const who = checkPackage(files);
  const manifestBytes = installedManifest(files.get(MANIFEST_PATH), who);
  for (const [from, to] of layout(files, who)) {
    const file = join(stage, ...to.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, from === MANIFEST_PATH ? manifestBytes : files.get(from));
  }
  return { ref: `${who.cls}/${who.id}`, id: who.id, cls: who.cls, ...(who.version ? { version: who.version } : {}), ...(who.set ? { set: who.set } : {}) };
}
