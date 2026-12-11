// node --test scripts/companion/import-companion.test.mjs
// The importer copies one companion from the source into Nakama's companions folder: only the runtime files the
// manifest names, each checked, the source only read, and no path outside the source or outside the target.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ImportRefused, importCompanion } from './import-companion.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'import-companion.mjs');

const GLB = (text) => Buffer.concat([Buffer.from('glTF'), Buffer.from(text)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('atlas')]);
const MODEL = GLB('-lean-model');
/** The source's shared obstacle stage, and a manifest change that names it as the source's companions do. */
const STAGE = JSON.stringify({ obstacles: { hurdle: { shape: 'box', at: 5.2 } }, route: [['over', 'hurdle']] });
const staged = (stage = 'stage/obstacles.json') => (m) => ({ ...m, obstacles: { stage, actions: { over: 'stand' } } });

/** A source with one fox, as the source lays a companion out, plus the things that must never come across. */
function source(change = (manifest) => manifest) {
  const base = mkdtempSync(join(tmpdir(), 'nakama-import-'));
  const root = join(base, 'source');
  const family = join(root, 'companions', 'ground-quadruped');
  const fox = join(family, 'darkfox');
  for (const dir of ['model', 'clips', 'face', 'rig', 'shots']) mkdirSync(join(fox, dir), { recursive: true });
  writeFileSync(join(family, 'family.json'), JSON.stringify({ family: 'ground-quadruped', joints: [] }));
  writeFileSync(join(fox, 'model', 'fox-lean.glb'), MODEL);
  writeFileSync(join(fox, 'model', 'fox-full.glb'), GLB('-the-60k-source'));
  writeFileSync(join(fox, 'clips', 'stand.glb'), GLB('-stand'));
  writeFileSync(join(fox, 'clips', 'walk.glb'), GLB('-walk'));
  writeFileSync(join(fox, 'clips', 'unlisted.glb'), GLB('-unlisted'));
  writeFileSync(join(fox, 'face', 'face.png'), PNG);
  writeFileSync(join(fox, 'face', 'face.json'), '{}');
  writeFileSync(join(fox, 'rig', 'fox-rig.blend'), 'BLENDER');
  writeFileSync(join(fox, 'shots', 'tour.png'), PNG);
  writeFileSync(join(base, 'outside.glb'), GLB('-outside'));
  // The source's shared stage folder sits at its root, beside `companions`; only a manifest that names it brings it.
  mkdirSync(join(root, 'stage'));
  writeFileSync(join(root, 'stage', 'obstacles.json'), STAGE);
  writeFileSync(join(root, 'stage', 'notes.json'), '{}');
  writeFileSync(join(base, 'outside.json'), '{"outside":true}');
  const manifest = change({
    manifest: 2, id: 'darkfox', name: 'Dark Fox (optimized)', family: 'ground-quadruped',
    skeleton: { family: '../family.json', root: 'Root' },
    model: { file: 'model/fox-lean.glb', bytes: MODEL.length, fullDetail: { file: 'model/fox-full.glb' } },
    models: [{ file: 'model/fox-full.glb' }],
    rigSource: 'rig/fox-rig.blend',
    face: { atlas: { file: 'face/face.png' } },
    clips: [{ name: 'stand', file: 'clips/stand.glb' }, { name: 'walk', file: 'clips/walk.glb' }],
  });
  writeFileSync(join(fox, 'companion.json'), JSON.stringify(manifest));
  return { base, root, fox, out: join(base, 'nakama', 'library', 'companions'), done: () => rmSync(base, { recursive: true, force: true }) };
}

/** Every file under a folder with its size and time, to show a tree was not touched. */
function snapshot(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => { const p = join(e.parentPath ?? e.path, e.name); const s = statSync(p); return `${p} ${s.size} ${s.mtimeMs}`; })
    .sort();
}
const tree = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath ?? e.path, e.name).slice(dir.length + 1).replace(/\\/g, '/')).sort() : []);

async function refused(run, pattern) {
  await assert.rejects(run, (err) => { assert.ok(err instanceof ImportRefused, String(err)); assert.match(err.message, pattern); return true; });
}

test('copies the runtime files the manifest names, and nothing else', async () => {
  const l = source();
  try {
    const before = snapshot(l.root);
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(tree(l.out), [
      'ground-quadruped/darkfox/clips/stand.glb',
      'ground-quadruped/darkfox/clips/walk.glb',
      'ground-quadruped/darkfox/companion.json',
      'ground-quadruped/darkfox/face/face.png',
      'ground-quadruped/darkfox/model/fox-lean.glb',
      'ground-quadruped/family.json',
      'index.json',
    ]);
    // The manifest and the model are the source's bytes, unchanged.
    assert.deepEqual(readFileSync(join(l.out, 'ground-quadruped', 'darkfox', 'companion.json')), readFileSync(join(l.fox, 'companion.json')));
    assert.deepEqual(readFileSync(join(l.out, 'ground-quadruped', 'darkfox', 'model', 'fox-lean.glb')), MODEL);
    assert.deepEqual(JSON.parse(readFileSync(join(l.out, 'index.json'), 'utf8')).companions, [{ name: 'Dark Fox (optimized)', path: 'ground-quadruped/darkfox' }]);
    // The report lists every file with its size, and the model with the size the manifest states.
    assert.deepEqual(result.files.map((f) => f.rel).sort(), tree(l.out));
    const model = result.files.find((f) => f.rel.endsWith('fox-lean.glb'));
    assert.equal(model.bytes, MODEL.length);
    assert.equal(model.stated, MODEL.length);
    assert.deepEqual(result.removed, []);
    // The source is only read.
    assert.deepEqual(snapshot(l.root), before);
  } finally { l.done(); }
});

test('a second import lists the companion once and replaces it whole: a file the manifest does not name is removed', async () => {
  const l = source();
  try {
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    writeFileSync(join(l.out, 'ground-quadruped', 'darkfox', 'portrait.png'), PNG);
    const again = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.equal(JSON.parse(readFileSync(join(l.out, 'index.json'), 'utf8')).companions.length, 1);
    assert.deepEqual(again.removed, ['ground-quadruped/darkfox/portrait.png']);
    assert.ok(!existsSync(join(l.out, 'ground-quadruped', 'darkfox', 'portrait.png')));
  } finally { l.done(); }
});

test('a same-id import of a smaller set removes the old set\'s clips and the folders that leaves empty, and nothing outside the companion', async () => {
  const l = source();
  try {
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    // An older set had a folder of its own, and another companion and the stage sit beside it.
    mkdirSync(join(l.out, 'ground-quadruped', 'darkfox', 'old', 'deep'), { recursive: true });
    writeFileSync(join(l.out, 'ground-quadruped', 'darkfox', 'old', 'deep', 'gone.glb'), GLB('-old'));
    mkdirSync(join(l.out, 'ground-quadruped', 'otherfox'), { recursive: true });
    writeFileSync(join(l.out, 'ground-quadruped', 'otherfox', 'keep.glb'), GLB('-keep'));
    // The new set drops `walk`.
    const m = JSON.parse(readFileSync(join(l.fox, 'companion.json'), 'utf8'));
    writeFileSync(join(l.fox, 'companion.json'), JSON.stringify({ ...m, clips: m.clips.filter((c) => c.name !== 'walk') }));
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(result.removed, ['ground-quadruped/darkfox/clips/walk.glb', 'ground-quadruped/darkfox/old/deep/gone.glb']);
    assert.deepEqual(tree(join(l.out, 'ground-quadruped', 'darkfox')), ['clips/stand.glb', 'companion.json', 'face/face.png', 'model/fox-lean.glb']);
    assert.ok(!existsSync(join(l.out, 'ground-quadruped', 'darkfox', 'old')));
    assert.ok(existsSync(join(l.out, 'ground-quadruped', 'otherfox', 'keep.glb')));
    assert.ok(existsSync(join(l.out, 'ground-quadruped', 'family.json')));
  } finally { l.done(); }
});

/** A family file of the test source's family with these joints ([name, parent]). */
const familyOf = (joints, rest = {}) => JSON.stringify({ family: 'ground-quadruped', root: 'Root', ...rest, joints: joints.map(([name, parent]) => ({ name, parent })) });
const ROOT_ONLY = [['Root', null]];
const GROWN = [['Root', null], ['Spine', 'Root']];

test('a family file that grows the installed one replaces it; one the installed file already holds is kept', async () => {
  const l = source();
  const familyFile = join(l.root, 'companions', 'ground-quadruped', 'family.json');
  const installed = join(l.out, 'ground-quadruped', 'family.json');
  try {
    writeFileSync(familyFile, familyOf(ROOT_ONLY));
    assert.equal((await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out })).familyFile, 'written');
    writeFileSync(familyFile, familyOf(GROWN));
    const grown = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.equal(grown.familyFile, 'written');
    assert.equal(readFileSync(installed, 'utf8'), familyOf(GROWN));
    // A companion of the class with the smaller skeleton: the grown file stays, and is not in the files written.
    writeFileSync(familyFile, familyOf(ROOT_ONLY));
    const kept = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.equal(kept.familyFile, 'kept');
    assert.equal(readFileSync(installed, 'utf8'), familyOf(GROWN));
    assert.ok(!kept.files.some((f) => f.rel === 'ground-quadruped/family.json'));
  } finally { l.done(); }
});

for (const [what, joints, rest] of [
  ['each lacks a joint of the other', [['Root', null], ['Tail', 'Root']], {}],
  ['moves a joint under another parent', [['Root', null], ['Spine', 'Tail'], ['Tail', 'Root']], {}],
  ['differs beyond its joints', GROWN, { chains: { tail: ['Tail'] } }],
]) {
  test(`a family file that ${what} is refused, and nothing is written`, async () => {
    const l = source();
    const familyFile = join(l.root, 'companions', 'ground-quadruped', 'family.json');
    try {
      writeFileSync(familyFile, familyOf(GROWN));
      await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
      const before = snapshot(l.out);
      writeFileSync(familyFile, familyOf(joints, rest));
      writeFileSync(join(l.fox, 'clips', 'stand.glb'), GLB('-stand-changed'));
      await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /family\.json/);
      assert.deepEqual(snapshot(l.out), before);
    } finally { l.done(); }
  });
}

test('a model that is not the size the manifest states is refused, and nothing is written', async () => {
  const l = source((m) => ({ ...m, model: { ...m.model, bytes: MODEL.length + 1 } }));
  try {
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /manifest states/);
    assert.deepEqual(tree(l.out), []);
  } finally { l.done(); }
});

for (const [what, file] of [
  ['a parent folder', '../../../outside.glb'],
  ['a parent folder inside the path', 'clips/../../../../outside.glb'],
  ['an absolute path', '/outside.glb'],
  ['a drive letter', 'C:/outside.glb'],
  ['a backslash path', 'clips\\stand.glb'],
  ['a dot folder', './clips/stand.glb'],
  ['an empty part', 'clips//stand.glb'],
  ['a file stream', 'clips/stand.glb:stream'],
  ['a Blender file', 'rig/fox-rig.blend'],
  ['a file with no type', 'clips/stand'],
  ['no file at all', undefined],
]) {
  test(`a clip named by ${what} is refused, and nothing is written`, async () => {
    const l = source((m) => ({ ...m, clips: [...m.clips, { name: 'bad', file }] }));
    try {
      await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /clip bad/);
      assert.deepEqual(tree(l.out), []);
    } finally { l.done(); }
  });
}

test('a model or a face atlas named outside the companion folder is refused', async () => {
  const model = source((m) => ({ ...m, model: { ...m.model, file: '../../../outside.glb' } }));
  const atlas = source((m) => ({ ...m, face: { atlas: { file: '../../../outside.png' } } }));
  try {
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: model.root, out: model.out }), /the model/);
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: atlas.root, out: atlas.out }), /the face atlas/);
    assert.deepEqual([...tree(model.out), ...tree(atlas.out)], []);
  } finally { model.done(); atlas.done(); }
});

test('a clip folder in the source that is a junction to somewhere else is refused', async () => {
  const l = source((m) => ({ ...m, clips: [...m.clips, { name: 'linked', file: 'linked/outside.glb' }] }));
  try {
    symlinkSync(l.base, join(l.fox, 'linked'), 'junction');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /leads outside the source/);
    assert.deepEqual(tree(l.out), []);
  } finally { l.done(); }
});

test('a source companion folder that is itself a junction is refused', async () => {
  const l = source();
  try {
    symlinkSync(l.fox, join(l.root, 'companions', 'ground-quadruped', 'alias'), 'junction');
    await refused(() => importCompanion({ ref: 'ground-quadruped/alias', source: l.root, out: l.out }), /is a link/);
  } finally { l.done(); }
});

test('a file that is not what its name says is refused', async () => {
  const l = source();
  try {
    writeFileSync(join(l.fox, 'clips', 'walk.glb'), 'MZ-not-a-model');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /not the kind of file/);
    assert.deepEqual(tree(l.out), []);
  } finally { l.done(); }
});

test('a clip the manifest names that the source does not have is refused', async () => {
  const l = source((m) => ({ ...m, clips: [...m.clips, { name: 'gone', file: 'clips/gone.glb' }] }));
  try {
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /clip gone.*not in the source/);
  } finally { l.done(); }
});

test('a target folder that is a junction out of the companions folder is refused, and nothing lands outside', async () => {
  const l = source();
  try {
    const elsewhere = join(l.base, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(join(l.out, 'ground-quadruped', 'darkfox'), { recursive: true });
    symlinkSync(elsewhere, join(l.out, 'ground-quadruped', 'darkfox', 'clips'), 'junction');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /leads outside/);
    assert.deepEqual(readdirSync(elsewhere), []);
  } finally { l.done(); }
});

for (const ref of ['../darkfox', 'ground-quadruped/..', 'ground-quadruped', 'ground-quadruped/darkfox/clips', 'humanoid/anime+ground-quadruped/fox',
  'ground-quadruped\\darkfox', 'C:/darkfox', '/ground-quadruped/darkfox', '']) {
  test(`the companion name ${JSON.stringify(ref)} is refused`, async () => {
    const l = source();
    try {
      await refused(() => importCompanion({ ref, source: l.root, out: l.out }), /not <family>\/<id>/);
    } finally { l.done(); }
  });
}

test('a manifest for another companion, another family, another version or another family file is refused', async () => {
  const cases = [
    [(m) => ({ ...m, id: 'fox' }), /not ground-quadruped\/darkfox/],
    [(m) => ({ ...m, family: 'humanoid' }), /not ground-quadruped\/darkfox/],
    [(m) => ({ ...m, manifest: 1 }), /version 1/],
    [(m) => ({ ...m, skeleton: { family: '../../humanoid/family.json' } }), /skeleton\.family/],
    [(m) => ({ ...m, clips: [] }), /no clips/],
    [(m) => ({ ...m, model: { file: 'model/fox-lean.glb' } }), /no size/],
  ];
  for (const [change, pattern] of cases) {
    const l = source(change);
    try {
      await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), pattern);
      assert.deepEqual(tree(l.out), []);
    } finally { l.done(); }
  }
});

const OTHER = { name: 'Wolf', path: 'ground-quadruped/wolf' };

test('the index keeps the companions it already lists, and no temp file is left beside it', async () => {
  const l = source();
  try {
    mkdirSync(l.out, { recursive: true });
    writeFileSync(join(l.out, 'index.json'), JSON.stringify({ note: 'old', companions: [OTHER] }));
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(JSON.parse(readFileSync(join(l.out, 'index.json'), 'utf8')).companions,
      [{ name: 'Dark Fox (optimized)', path: 'ground-quadruped/darkfox' }, OTHER]);
    assert.deepEqual(readdirSync(l.out).sort(), ['ground-quadruped', 'index.json']);
  } finally { l.done(); }
});

for (const [what, text, pattern] of [
  ['half written', `{"note":"old","companions":[${JSON.stringify(OTHER)},{"name":"Dark`, /index\.json is not JSON; fix or delete it/],
  ['not a list of companions', JSON.stringify({ note: 'old', companions: { wolf: OTHER } }), /index\.json has no companions list; fix or delete it/],
  ['not an object', 'null', /index\.json has no companions list; fix or delete it/],
  ['listing a companion with no path', JSON.stringify({ note: 'old', companions: [OTHER, { name: 'Lost' }] }), /index\.json lists a companion with no name or no path; fix or delete it/],
]) {
  test(`an index that is ${what} is refused: it is left as it was and nothing is written`, async () => {
    const l = source();
    try {
      mkdirSync(l.out, { recursive: true });
      writeFileSync(join(l.out, 'index.json'), text);
      await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), pattern);
      // The other companion's entry is still in the file for whoever mends it.
      assert.equal(readFileSync(join(l.out, 'index.json'), 'utf8'), text);
      assert.deepEqual(tree(l.out), ['index.json']);
    } finally { l.done(); }
  });
}

test('an index that is a link is refused, and nothing is written', async () => {
  const l = source();
  try {
    const elsewhere = join(l.base, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(l.out, { recursive: true });
    symlinkSync(elsewhere, join(l.out, 'index.json'), 'junction');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /index\.json is a link/);
    assert.deepEqual(tree(l.out), []);
    assert.deepEqual(readdirSync(elsewhere), []);
  } finally { l.done(); }
});

/** Every folder and file under a folder, each file with its bytes' SHA-256: equal means byte for byte the same tree. */
function contents(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => { const p = join(e.parentPath ?? e.path, e.name); return `${p.slice(dir.length + 1).replace(/\\/g, '/')} ${e.isFile() ? createHash('sha256').update(readFileSync(p)).digest('hex') : (e.isDirectory() ? 'folder' : 'link')}`; })
    .sort();
}

test('a failure at any step of the commit leaves the whole previous install byte for byte as it was', async () => {
  const l = source(staged());
  const familyFile = join(l.root, 'companions', 'ground-quadruped', 'family.json');
  try {
    writeFileSync(familyFile, familyOf(ROOT_ONLY));
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    // Another companion of the class and an extra file of the fox's own are part of the previous install too.
    mkdirSync(join(l.out, 'ground-quadruped', 'otherfox'), { recursive: true });
    writeFileSync(join(l.out, 'ground-quadruped', 'otherfox', 'keep.glb'), GLB('-keep'));
    writeFileSync(join(l.out, 'ground-quadruped', 'darkfox', 'portrait.png'), PNG);
    const previous = contents(l.out);
    // The source's fox changes everything the commit replaces: its name and a clip, its set (walk dropped), the family
    // file (grown) and the obstacle stage.
    const m = JSON.parse(readFileSync(join(l.fox, 'companion.json'), 'utf8'));
    writeFileSync(join(l.fox, 'companion.json'), JSON.stringify({ ...m, name: 'Dark Fox (changed)', clips: m.clips.filter((c) => c.name !== 'walk') }));
    writeFileSync(join(l.fox, 'clips', 'stand.glb'), GLB('-stand-changed'));
    writeFileSync(familyFile, familyOf(GROWN));
    writeFileSync(join(l.root, 'stage', 'obstacles.json'), JSON.stringify({ obstacles: {}, route: [] }));
    // Fail at the first step, then the second, and so on, until the commit has no step left to fail at.
    const steps = [];
    for (let failAt = 1; ; failAt++) {
      let n = 0;
      const fault = new Error(`a fault at step ${failAt}`);
      const run = importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out, onCommitStep: (step) => { if (++n === failAt) { steps.push(step); throw fault; } } });
      if (await run.then(() => false, (err) => { assert.equal(err, fault); return true; })) {
        assert.deepEqual(contents(l.out), previous, `after a fault at "${steps.at(-1)}"`);
        continue;
      }
      break;
    }
    // Every step was failed once: the companion aside and into place, the family file, the stage, then the index.
    assert.equal(steps.length, 8);
    assert.match(steps.at(-1), /move into place .*index\.json$/);
    // The run with no fault replaced it all, and left no staging folder.
    assert.equal(JSON.parse(readFileSync(join(l.out, 'index.json'), 'utf8')).companions[0].name, 'Dark Fox (changed)');
    assert.equal(readFileSync(join(l.out, 'ground-quadruped', 'family.json'), 'utf8'), familyOf(GROWN));
    assert.deepEqual(tree(join(l.out, 'ground-quadruped', 'darkfox')), ['clips/stand.glb', 'companion.json', 'face/face.png', 'model/fox-lean.glb']);
    assert.ok(existsSync(join(l.out, 'ground-quadruped', 'otherfox', 'keep.glb')));
    assert.deepEqual(readdirSync(l.out).filter((n) => n.startsWith('.import-')), []);
  } finally { l.done(); }
});

test('a target companion folder that is a junction to a sibling companion is refused, and the sibling stays byte for byte', async () => {
  const l = source();
  try {
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    // The sibling: another companion of the class, installed, with files the fox's manifest does not name.
    const sibling = join(l.out, 'ground-quadruped', 'wolf');
    mkdirSync(join(sibling, 'clips'), { recursive: true });
    writeFileSync(join(sibling, 'companion.json'), '{"id":"wolf"}');
    writeFileSync(join(sibling, 'clips', 'howl.glb'), GLB('-howl'));
    rmSync(join(l.out, 'ground-quadruped', 'darkfox'), { recursive: true });
    symlinkSync(sibling, join(l.out, 'ground-quadruped', 'darkfox'), 'junction');
    const before = contents(sibling);
    const index = readFileSync(join(l.out, 'index.json'));
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /ground-quadruped\/darkfox is a link .*leads outside/);
    assert.deepEqual(contents(sibling), before);
    assert.deepEqual(readFileSync(join(l.out, 'index.json')), index);
    assert.deepEqual(readdirSync(l.out).filter((n) => n.startsWith('.import-')), []);
  } finally { l.done(); }
});

test('a target class folder that is a junction to another class is refused, and that class stays byte for byte', async () => {
  const l = source();
  try {
    const other = join(l.out, 'winged-quadruped');
    mkdirSync(join(other, 'dragon'), { recursive: true });
    writeFileSync(join(other, 'family.json'), '{"family":"winged-quadruped","joints":[]}');
    writeFileSync(join(other, 'dragon', 'companion.json'), '{"id":"dragon"}');
    symlinkSync(other, join(l.out, 'ground-quadruped'), 'junction');
    const before = contents(other);
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /ground-quadruped is a link .*leads outside/);
    assert.deepEqual(contents(other), before);
  } finally { l.done(); }
});

test('the manifest is the last companion file written, and the index comes after it', async () => {
  const l = source();
  try {
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(result.files.slice(-2).map((f) => f.rel), ['ground-quadruped/darkfox/companion.json', 'index.json']);
  } finally { l.done(); }
});

test('a clip that names the manifest itself does not move the manifest forward in the write order', async () => {
  const l = source((m) => ({ ...m, clips: [{ name: 'self', file: 'companion.json' }, ...m.clips] }));
  try {
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(result.files.map((f) => f.rel).filter((rel) => rel.endsWith('companion.json')), ['ground-quadruped/darkfox/companion.json']);
    assert.deepEqual(result.files.slice(-2).map((f) => f.rel), ['ground-quadruped/darkfox/companion.json', 'index.json']);
  } finally { l.done(); }
});

test('a name of 80 characters goes into the index; a longer one is refused and nothing is written', async () => {
  const fits = source((m) => ({ ...m, name: 'n'.repeat(80) }));
  const long = source((m) => ({ ...m, name: 'n'.repeat(81) }));
  try {
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: fits.root, out: fits.out });
    assert.equal(JSON.parse(readFileSync(join(fits.out, 'index.json'), 'utf8')).companions[0].name, 'n'.repeat(80));
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: long.root, out: long.out }), /name is 81 characters.*at most 80/);
    assert.deepEqual(tree(long.out), []);
  } finally { fits.done(); long.done(); }
});

// Port S7: a companion's manifest names the source's shared obstacle stage (`obstacles.stage`, a file at the source's
// root, not in the companion's folder). It comes across to the same place under Nakama's companions folder.
test('the obstacle stage a manifest names comes across from the source root, written before the manifest', async () => {
  const l = source(staged());
  try {
    const before = snapshot(l.root);
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(tree(l.out), [
      'ground-quadruped/darkfox/clips/stand.glb',
      'ground-quadruped/darkfox/clips/walk.glb',
      'ground-quadruped/darkfox/companion.json',
      'ground-quadruped/darkfox/face/face.png',
      'ground-quadruped/darkfox/model/fox-lean.glb',
      'ground-quadruped/family.json',
      'index.json',
      'stage/obstacles.json',
    ]);
    assert.equal(readFileSync(join(l.out, 'stage', 'obstacles.json'), 'utf8'), STAGE);
    assert.equal(result.files.find((f) => f.rel === 'stage/obstacles.json').bytes, Buffer.byteLength(STAGE));
    assert.deepEqual(result.files.slice(-3).map((f) => f.rel), ['stage/obstacles.json', 'ground-quadruped/darkfox/companion.json', 'index.json']);
    assert.deepEqual(result.removed, []);
    assert.deepEqual(snapshot(l.root), before);
    // A second import writes the same files again and nothing more.
    await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.equal(tree(l.out).length, 8);
  } finally { l.done(); }
});

for (const [what, stage] of [
  ['a parent folder', '../outside.json'],
  ['a parent folder inside the path', 'stage/../../outside.json'],
  ['a file at the source root', 'obstacles.json'],
  ['a file of another folder', 'companions/index.json'],
  ['a family`s skeleton file', 'ground-quadruped/family.json'],
  ['a deeper folder', 'stage/deep/obstacles.json'],
  ['the stage folder in another case', 'Stage/obstacles.json'],
  ['a file that is not .json', 'stage/obstacles.glb'],
  ['an absolute path', '/stage/obstacles.json'],
  ['a drive letter', 'C:/stage/obstacles.json'],
  ['a backslash path', 'stage\\obstacles.json'],
  ['a file stream', 'stage/obstacles.json:stream'],
  ['something that is not a path', 7],
  ['an empty path', ''],
]) {
  test(`an obstacle stage named by ${what} is refused, and nothing is written`, async () => {
    const l = source(staged(stage));
    try {
      await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /the obstacle stage/);
      assert.deepEqual(tree(l.out), []);
    } finally { l.done(); }
  });
}

test('an obstacle stage the source does not have, or one that is not a JSON object, is refused, and nothing is written', async () => {
  const gone = source(staged('stage/gone.json'));
  const broken = source(staged());
  const list = source(staged());
  try {
    writeFileSync(join(broken.root, 'stage', 'obstacles.json'), '{"obstacles":');
    writeFileSync(join(list.root, 'stage', 'obstacles.json'), '[]');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: gone.root, out: gone.out }), /the obstacle stage.*not in the source/);
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: broken.root, out: broken.out }), /the obstacle stage is not a JSON object/);
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: list.root, out: list.out }), /the obstacle stage is not a JSON object/);
    assert.deepEqual([...tree(gone.out), ...tree(broken.out), ...tree(list.out)], []);
  } finally { gone.done(); broken.done(); list.done(); }
});

test('a source stage folder that is a junction to somewhere else is refused', async () => {
  const l = source(staged('stage/outside.json'));
  try {
    rmSync(join(l.root, 'stage'), { recursive: true });
    symlinkSync(l.base, join(l.root, 'stage'), 'junction');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /the obstacle stage.*leads outside the source/);
    assert.deepEqual(tree(l.out), []);
  } finally { l.done(); }
});

test('a target stage folder that is a junction out of the companions folder is refused, and nothing lands outside', async () => {
  const l = source(staged());
  try {
    const elsewhere = join(l.base, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(l.out, { recursive: true });
    symlinkSync(elsewhere, join(l.out, 'stage'), 'junction');
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), /leads outside/);
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.deepEqual(tree(l.out).filter((rel) => !rel.startsWith('stage/')), []);
  } finally { l.done(); }
});

test('a family folder named as the shared stage folder is refused', async () => {
  const l = source();
  try {
    await refused(() => importCompanion({ ref: 'stage/darkfox', source: l.root, out: l.out }), /shared stage folder/);
    await refused(() => importCompanion({ ref: 'Stage/darkfox', source: l.root, out: l.out }), /shared stage folder/);
  } finally { l.done(); }
});

test('a source that is not there is refused', async () => {
  const l = source();
  try {
    await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: join(l.base, 'none'), out: l.out }), /no source at/);
  } finally { l.done(); }
});

/** Runs `fn` with NAKAMA_COMPANION_SOURCE set to `value` (undefined: unset), and puts the variable back after. */
async function withSourceEnv(value, fn) {
  const had = Object.hasOwn(process.env, 'NAKAMA_COMPANION_SOURCE');
  const was = process.env.NAKAMA_COMPANION_SOURCE;
  if (value === undefined) delete process.env.NAKAMA_COMPANION_SOURCE;
  else process.env.NAKAMA_COMPANION_SOURCE = value;
  try { return await fn(); } finally {
    if (had) process.env.NAKAMA_COMPANION_SOURCE = was;
    else delete process.env.NAKAMA_COMPANION_SOURCE;
  }
}

test('with no source named, by option or NAKAMA_COMPANION_SOURCE, the import is refused with what to pass, and nothing is written', async () => {
  const l = source();
  try {
    for (const env of [undefined, '', '   ']) {
      await withSourceEnv(env, () => refused(
        () => importCompanion({ ref: 'ground-quadruped/darkfox', out: l.out }),
        /^no source named: pass --source <dir> or set NAKAMA_COMPANION_SOURCE, the folder that holds companions\/ground-quadruped\/darkfox$/,
      ));
    }
    assert.equal(existsSync(l.out), false);
  } finally { l.done(); }
});

test('NAKAMA_COMPANION_SOURCE names the source when no option does', async () => {
  const l = source();
  try {
    const result = await withSourceEnv(l.root, () => importCompanion({ ref: 'ground-quadruped/darkfox', out: l.out }));
    assert.equal(result.id, 'darkfox');
  } finally { l.done(); }
});

test('the command line takes --source, and refuses without one', () => {
  const l = source();
  try {
    const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, NAKAMA_COMPANION_SOURCE: '' } });
    const none = run('ground-quadruped/darkfox', '--out', l.out);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /import refused: no source named: pass --source <dir> or set NAKAMA_COMPANION_SOURCE/);
    assert.equal(existsSync(l.out), false);
    const named = run('ground-quadruped/darkfox', '--source', l.root, '--out', l.out);
    assert.equal(named.status, 0, named.stderr);
    assert.ok(existsSync(join(l.out, 'ground-quadruped', 'darkfox', 'companion.json')));
  } finally { l.done(); }
});

// Swap part 1, the prepare half: the base set's labels, canFly and the spring profile come across as the source wrote them.
const FLIGHT = { hover: 'stand', forward: 'walk', takeOff: 'stand', land: 'stand', speed: 1 };
const labelled = (more = {}) => (m) => ({
  ...m,
  locomotion: { flight: false, walk: { clip: 'walk', speed: 0.4 }, run: null },
  springs: { follow: 0.9, chains: [{ name: 'tail', joints: ['Tail1'], stiffness: 2.6, drag: 0.22 }] },
  clips: [{ name: 'stand', file: 'clips/stand.glb', set: 'idle', role: 'idle' }, { name: 'walk', file: 'clips/walk.glb', set: 'calm', role: 'locomotion' }],
  ...more,
});

test('set, role, canFly and the spring profile come across byte for byte, with no label word to report', async () => {
  const l = source(labelled({ canFly: false }));
  try {
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.equal(result.labelWords, undefined);
    const copied = JSON.parse(readFileSync(join(l.out, 'ground-quadruped', 'darkfox', 'companion.json'), 'utf8'));
    assert.deepEqual(copied, JSON.parse(readFileSync(join(l.fox, 'companion.json'), 'utf8')));
    assert.deepEqual(copied.clips.map((c) => [c.set, c.role]), [['idle', 'idle'], ['calm', 'locomotion']]);
    assert.equal(copied.canFly, false);
    assert.equal(copied.springs.chains[0].stiffness, 2.6);
  } finally { l.done(); }
});

test('a set or role word outside the base set is imported and reported, never refused', async () => {
  const l = source(labelled({ clips: [{ name: 'stand', file: 'clips/stand.glb', role: 'hold-loop' }, { name: 'walk', file: 'clips/walk.glb', set: 'sleepy', role: 'locomotion loop' }] }));
  try {
    const result = await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out });
    assert.deepEqual(result.labelWords, ['clip stand: role "hold-loop"', 'clip walk: set "sleepy"', 'clip walk: role "locomotion loop"']);
    assert.ok(existsSync(join(l.out, 'ground-quadruped', 'darkfox', 'companion.json')));
  } finally { l.done(); }
});

for (const [what, more, pattern] of [
  ['canFly true on a ground body', { canFly: true }, /canFly is true, but locomotion.flight says it does not fly/],
  ['canFly false on a flier', { canFly: false, locomotion: { flight: FLIGHT, walk: { clip: 'walk', speed: 0.4 }, run: null } }, /canFly is false, but locomotion.flight says it flies/],
  ['canFly that is not true or false', { canFly: 'yes' }, /canFly is not true or false/],
]) {
  test(`${what} is refused, and nothing is written`, async () => {
    const l = source(labelled(more));
    try {
      await refused(() => importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out }), pattern);
      assert.deepEqual(tree(l.out), []);
    } finally { l.done(); }
  });
}

test('canFly true on a flier agrees and imports', async () => {
  const l = source(labelled({ canFly: true, locomotion: { flight: FLIGHT, walk: { clip: 'walk', speed: 0.4 }, run: null } }));
  try {
    assert.equal((await importCompanion({ ref: 'ground-quadruped/darkfox', source: l.root, out: l.out })).id, 'darkfox');
  } finally { l.done(); }
});
