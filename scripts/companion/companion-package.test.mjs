// node --test scripts/companion/companion-package.test.mjs
// A companion package (.companion.zip) comes in through the importer: checked against its own list, laid out
// as Nakama installs a companion (family.json one folder up, skeleton.family "../family.json", the set's clips beside
// the manifest), the zip only read, and no temp folder left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { ImportRefused, importPackage } from './import-companion.mjs';
import { MAX_PACKAGE_BYTES, PackageRefused, readZip } from './companion-package.mjs';

const GLB = (text) => Buffer.concat([Buffer.from('glTF'), Buffer.from(text)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('atlas')]);
const MODEL = GLB('-fox-15k');
const sha = (b) => createHash('sha256').update(b).digest('hex');

/**
 * A zip of these entries ([name, bytes, method?, stated?]), as a plain zip writer lays one out (method 8 deflates).
 * `stated` is the unpacked size the zip states for the entry, when it lies about it.
 */
function zipOf(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, bytes, method = 8, stated = bytes.length] of entries) {
    const n = Buffer.from(name), data = method === 8 ? deflateRawSync(bytes) : bytes, crc = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(stated, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(stated, 24); central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const FAMILY = JSON.stringify({ family: 'ground-quadruped', root: 'Root', joints: [{ name: 'Root', parent: null }] });
const manifestOf = (change = (m) => m) => change({
  manifest: 2, id: 'testfox', name: 'Test Fox', family: 'ground-quadruped',
  skeleton: { family: 'family.json', root: 'Root', joints: 1 },
  model: { file: 'model/fox.glb', bytes: MODEL.length },
  face: { atlas: { file: 'face/face.png' } },
  clips: [{ name: 'stand', file: 'clips/stand.glb' }, { name: 'dance', file: 'clips/dance.glb' }],
});

/** A package's files, as its packer writes them: [path, bytes]. */
function packageFiles({ manifest = manifestOf(), set = [['stand', GLB('-stand')], ['dance', GLB('-dance')]] } = {}) {
  return [
    ['companion/companion.json', Buffer.from(JSON.stringify(manifest))],
    ['companion/face/face.png', PNG],
    ['companion/family.json', Buffer.from(FAMILY)],
    ['companion/model/fox.glb', MODEL],
    ...set.map(([name, bytes]) => [`set/clips/${name}.glb`, bytes]),
    ['set/set.json', Buffer.from('{"format":"nakama-animation-set"}')],
  ];
}

/** The package list for these files, then a change to it. */
const listOf = (files, change = (l) => l) => change({
  format: 'nakama-companion-package', formatVersion: 1, type: 'companion',
  companion: { id: 'testfox', version: '1.0.0', class: 'ground-quadruped', manifest: 'companion/companion.json' },
  animationSet: { version: '1.1.1' },
  files: files.map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) })),
});

/** A scratch place with a zip of the package in it. */
function scratch({ files = packageFiles(), list = (l) => l, extra = [] } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'nakama-pkgtest-'));
  const zip = join(base, 'testfox-1.0.0.companion.zip');
  writeFileSync(zip, zipOf([...files, ...extra, ['nakama-package.json', Buffer.from(JSON.stringify(listOf(files, list)))]]));
  return { base, zip, out: join(base, 'nakama', 'library', 'companions'), done: () => rmSync(base, { recursive: true, force: true }) };
}

const tree = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath ?? e.path, e.name).slice(dir.length + 1).replace(/\\/g, '/')).sort() : []);
const stagesLeft = () => readdirSync(tmpdir()).filter((n) => n.startsWith('nakama-package-')).sort();

async function refused(run, pattern) {
  await assert.rejects(run, (err) => { assert.ok(err instanceof ImportRefused, String(err)); assert.match(err.message, pattern); return true; });
}

test('a package installs as Nakama lays a companion out: family one folder up, the set\'s clips beside the manifest', async () => {
  const s = scratch();
  try {
    const zipBefore = readFileSync(s.zip);
    const stagesBefore = stagesLeft();
    const result = await importPackage({ zip: s.zip, out: s.out });
    assert.deepEqual(tree(s.out), [
      'ground-quadruped/family.json',
      'ground-quadruped/testfox/clips/dance.glb',
      'ground-quadruped/testfox/clips/stand.glb',
      'ground-quadruped/testfox/companion.json',
      'ground-quadruped/testfox/face/face.png',
      'ground-quadruped/testfox/model/fox.glb',
      'index.json',
    ]);
    const installed = JSON.parse(readFileSync(join(s.out, 'ground-quadruped', 'testfox', 'companion.json'), 'utf8'));
    assert.equal(installed.skeleton.family, '../family.json');
    // Only skeleton.family changes.
    assert.deepEqual({ ...installed, skeleton: { ...installed.skeleton, family: 'family.json' } }, manifestOf());
    assert.equal(readFileSync(join(s.out, 'ground-quadruped', 'family.json'), 'utf8'), FAMILY);
    assert.deepEqual(readFileSync(join(s.out, 'ground-quadruped', 'testfox', 'clips', 'dance.glb')), GLB('-dance'));
    assert.equal(result.set, '1.1.1');
    assert.equal(result.version, '1.0.0');
    assert.deepEqual(JSON.parse(readFileSync(join(s.out, 'index.json'), 'utf8')).companions, [{ name: 'Test Fox', path: 'ground-quadruped/testfox' }]);
    // The zip is only read, and the staging folder is gone.
    assert.deepEqual(readFileSync(s.zip), zipBefore);
    assert.deepEqual(stagesLeft(), stagesBefore);
  } finally { s.done(); }
});

test('a stored (uncompressed) entry reads the same as a deflated one', () => {
  const files = readZip(zipOf([['companion/a.json', Buffer.from('{"a":1}'), 0], ['companion/b.json', Buffer.from('{"b":2}'), 8]]));
  assert.deepEqual([...files.keys()], ['companion/a.json', 'companion/b.json']);
  assert.equal(files.get('companion/a.json').toString(), '{"a":1}');
});

test('a manifest already naming ../family.json is installed as its bytes', async () => {
  const manifest = manifestOf((m) => ({ ...m, skeleton: { ...m.skeleton, family: '../family.json' } }));
  const s = scratch({ files: packageFiles({ manifest }) });
  try {
    await importPackage({ zip: s.zip, out: s.out });
    assert.equal(readFileSync(join(s.out, 'ground-quadruped', 'testfox', 'companion.json'), 'utf8'), JSON.stringify(manifest));
  } finally { s.done(); }
});

test('the next package of the same id replaces the companion whole', async () => {
  const s = scratch();
  const smaller = scratch({ files: packageFiles({ manifest: manifestOf((m) => ({ ...m, clips: m.clips.slice(0, 1) })), set: [['stand', GLB('-stand')]] }) });
  try {
    await importPackage({ zip: s.zip, out: s.out });
    const result = await importPackage({ zip: smaller.zip, out: s.out });
    assert.deepEqual(result.removed, ['ground-quadruped/testfox/clips/dance.glb']);
    assert.deepEqual(tree(join(s.out, 'ground-quadruped', 'testfox')), ['clips/stand.glb', 'companion.json', 'face/face.png', 'model/fox.glb']);
  } finally { s.done(); smaller.done(); }
});

const changed = (path, bytes) => packageFiles().map(([p, b]) => [p, p === path ? bytes : b]);
for (const [what, setup, pattern] of [
  ['a zip entry the list does not name', { extra: [['companion/stray.glb', GLB('-stray')]] }, /does not list/],
  ['a file the list names that the zip lacks', { list: (l) => ({ ...l, files: [...l.files, { path: 'set/clips/ghost.glb', bytes: 1, sha256: sha(Buffer.from('x')) }] }) }, /does not hold/],
  ['a file whose SHA-256 is not the listed one', { list: (l) => ({ ...l, files: l.files.map((f) => (f.path === 'companion/model/fox.glb' ? { ...f, sha256: sha(Buffer.from('other')) } : f)) }) }, /SHA-256/],
  ['a file whose size is not the listed one', { list: (l) => ({ ...l, files: l.files.map((f) => (f.path === 'companion/face/face.png' ? { ...f, bytes: f.bytes + 1 } : f)) }) }, /states/],
  ['another package format', { list: (l) => ({ ...l, format: 'nakama-world-package' }) }, /reads nakama-companion-package/],
  ['a list for another companion than the manifest', { list: (l) => ({ ...l, companion: { ...l.companion, id: 'darkfox' } }) }, /the package is ground-quadruped\/darkfox/],
  ['a manifest naming its family file anywhere else', { files: changed('companion/companion.json', Buffer.from(JSON.stringify(manifestOf((m) => ({ ...m, skeleton: { ...m.skeleton, family: '../../family.json' } }))))) }, /skeleton\.family/],
  ['a path that climbs out', { extra: [['companion/../../evil.json', Buffer.from('{}')]] }, /plain relative path/],
  ['a backslash path', { extra: [['companion\\evil.json', Buffer.from('{}')]] }, /plain relative path/],
  ['a clip in the set that clashes with a companion file', { files: [...packageFiles(), ['companion/clips/stand.glb', GLB('-twice')]] }, /both land at clips\/stand\.glb/],
]) {
  test(`a package with ${what} is refused, and nothing is written`, async () => {
    const s = scratch(setup);
    try {
      const stagesBefore = stagesLeft();
      await refused(() => importPackage({ zip: s.zip, out: s.out }), pattern);
      assert.deepEqual(tree(s.out), []);
      assert.deepEqual(stagesLeft(), stagesBefore);
      await refusedOverSeeded(readFileSync(s.zip), pattern);
    } finally { s.done(); }
  });
}

/** What a library holds: its top folder's names, then every file under it with its bytes' SHA-256. */
const contents = (dir) => [...readdirSync(dir).sort(), ...tree(dir).map((rel) => `${rel} ${sha(readFileSync(join(dir, rel)))}`)];

/**
 * A library seeded with the good package, then a bad package imported over it: refused with `pattern`, the library
 * byte for byte as it was, and no staging folder left. `bad` is the zip's bytes, or writes the zip file itself.
 */
async function refusedOverSeeded(bad, pattern) {
  const s = scratch();
  try {
    await importPackage({ zip: s.zip, out: s.out });
    const before = contents(s.out);
    const stagesBefore = stagesLeft();
    const zip = join(s.base, 'bad.companion.zip');
    if (typeof bad === 'function') bad(zip);
    else writeFileSync(zip, bad);
    await refused(() => importPackage({ zip, out: s.out }), pattern);
    assert.deepEqual(contents(s.out), before);
    assert.deepEqual(stagesLeft(), stagesBefore);
  } finally { s.done(); }
}

/** The good package's zip entries with the list, then a change to them. */
const entriesOf = (change = (e) => e) => {
  const files = packageFiles();
  return change([...files, ['nakama-package.json', Buffer.from(JSON.stringify(listOf(files)))]]);
};
/** The model's entry with the unpacked size the zip states changed. */
const modelStating = (stated) => entriesOf((e) => e.map(([path, bytes]) => (path === 'companion/model/fox.glb' ? [path, bytes, 8, stated] : [path, bytes])));
/** A run of zeros a thousandth or so its size once deflated. */
const ZEROS = Buffer.alloc(16 * 1024 * 1024);
const MIB = 1024 * 1024;

for (const [what, bad, pattern] of [
  ['an entry the zip holds twice', zipOf(entriesOf((e) => [...e, ['companion/model/fox.glb', MODEL]])), /holds "companion\/model\/fox\.glb" twice/],
  ['two entries that differ only by case', zipOf(entriesOf((e) => [...e, ['companion/model/FOX.glb', MODEL]])), /holds "companion\/model\/FOX\.glb" twice/],
  ['an absolute path', zipOf(entriesOf((e) => [...e, ['/companion/evil.json', Buffer.from('{}')]])), /plain relative path/],
  ['a drive-letter path', zipOf(entriesOf((e) => [...e, ['C:/companion/evil.json', Buffer.from('{}')]])), /plain relative path/],
  ['a drive-relative path', zipOf(entriesOf((e) => [...e, ['C:evil.json', Buffer.from('{}')]])), /plain relative path/],
  ['an entry stating more unpacked bytes than it holds', zipOf(modelStating(MODEL.length + 100)), /fox\.glb" is \d+ bytes unpacked and the zip states/],
  ['a deflated entry that unpacks longer than it states', zipOf(modelStating(MODEL.length - 1)), /fox\.glb" does not inflate/],
  ['a small zip bomb: 16 MiB of zeros stating 1 KiB', zipOf(entriesOf((e) => [...e, ['set/clips/bomb.glb', ZEROS, 8, 1024]])), /bomb\.glb" does not inflate/],
  ['entries stating more than a package unpacks to', zipOf(entriesOf((e) => [...e, ...[1, 2, 3].map((n) => [`set/clips/big${n}.glb`, GLB('-tiny'), 8, 400 * MIB])])), /unpacks to more than/],
  ['a file bigger than a package is, refused before it is read', (zip) => { writeFileSync(zip, 'PK'); truncateSync(zip, MAX_PACKAGE_BYTES + 1); }, /is \d+ bytes; a package is at most/],
]) {
  test(`a package zip with ${what} is refused, and a seeded library is unchanged`, async () => {
    await refusedOverSeeded(bad, pattern);
  });
}

test('a zip whose entry does not match its CRC is refused', () => {
  const zip = zipOf([['companion/a.json', Buffer.from('{"a":1}'), 0]]);
  zip[30 + 'companion/a.json'.length] ^= 0xff; // the first byte of the stored data
  assert.throws(() => readZip(zip), (err) => err instanceof PackageRefused && /CRC/.test(err.message));
});

test('a file that is not a zip, or not a .companion.zip, is refused', async () => {
  const base = mkdtempSync(join(tmpdir(), 'nakama-pkgtest-'));
  try {
    writeFileSync(join(base, 'x.companion.zip'), 'not a zip at all, just text long enough to search');
    await refused(() => importPackage({ zip: join(base, 'x.companion.zip'), out: join(base, 'out') }), /not a zip/);
    await refused(() => importPackage({ zip: join(base, 'x.zip'), out: join(base, 'out') }), /\.companion\.zip/);
    await refused(() => importPackage({ zip: join(base, 'none.companion.zip'), out: join(base, 'out') }), /no package/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
