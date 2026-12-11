// node --test scripts/build/bundleCompanions.test.mjs
// Every companion package ships with its model: the bundle copies each companion's built prop.glb (gitignored, so
// `git ls-files` never lists it) and refuses to build a payload whose companion has no model (NAK-LOAD-001).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { companionModels, MISSING_MODEL_CODE, shipsLibraryFile } from './bundleCompanions.mjs';

function library(props) {
  const root = mkdtempSync(join(tmpdir(), 'nakama-bundle-'));
  for (const [id, { meta, glb }] of Object.entries(props)) {
    const dir = join(root, 'library', 'props', id);
    mkdirSync(dir, { recursive: true });
    if (meta !== undefined) writeFileSync(join(dir, 'prop.json'), typeof meta === 'string' ? meta : JSON.stringify(meta));
    if (glb) writeFileSync(join(dir, 'prop.glb'), 'glb');
  }
  return root;
}
const companion = { name: 'Baby dragon (D3)', category: 'companion', creature: { id: 'd3' } };

test('a companion whose built model is not tracked is copied beside its tracked files', async () => {
  const root = library({ d3: { meta: companion, glb: true } });
  try {
    assert.deepEqual(await companionModels(root, ['library/props/d3/prop.json']), ['library/props/d3/prop.glb']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a tracked model, and a prop that is not a companion, add nothing', async () => {
  const root = library({ d3: { meta: companion, glb: true }, chair: { meta: { category: 'furniture' }, glb: true }, mug: { meta: {}, glb: false } });
  try {
    assert.deepEqual(await companionModels(root, ['library/props/d3/prop.glb', 'library/props/chair/prop.glb']), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a companion package with no model fails the bundle loudly, naming the code and the package', async () => {
  const root = library({ d3: { meta: companion, glb: false } });
  try {
    await assert.rejects(companionModels(root, []), (err) => {
      assert.match(err.message, new RegExp(MISSING_MODEL_CODE));
      assert.match(err.message, /companion d3 has no model file/);
      assert.match(err.message, /library\/props\/d3\/prop\.glb/);
      return true;
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('every missing companion is named in the one failure', async () => {
  const root = library({ d3: { meta: companion, glb: false }, d4: { meta: { ...companion, creature: { id: 'd4' } }, glb: false } });
  try {
    await assert.rejects(companionModels(root, []), /companion d3 has no model file.*companion d4 has no model file/s);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an unreadable prop.json and a library with no props add nothing', async () => {
  const root = library({ broken: { meta: '{not json', glb: false } });
  try {
    assert.deepEqual(await companionModels(root, []), []);
    assert.deepEqual(await companionModels(join(root, 'nowhere'), []), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Blender source is authoring-only: nothing at runtime opens a `.blend`, so the payload carries none (52 tracked files,
// 6.6 MB, stay in the repo). The library's runtime files still ship.
test('a tracked .blend never ships; companion.json, a .glb and a .hdr still do', () => {
  for (const path of ['library/props/chair/chair.blend', 'library/worlds/room/World.BLEND', 'library/atmospheres/soft_day/sky.blend1']) {
    assert.equal(shipsLibraryFile(path), false, path);
  }
  for (const path of ['library/companions/winged-quadruped/dragon/companion.json', 'library/props/chair/prop.glb', 'library/atmospheres/soft_day/sky.hdr', 'library/props/chair/thumb.png']) {
    assert.equal(shipsLibraryFile(path), true, path);
  }
});

test('only shipping files are kept from a tracked list, order unchanged', () => {
  assert.deepEqual(
    ['library/props/a/prop.glb', 'library/props/a/a.blend', 'library/props/a/prop.json'].filter(shipsLibraryFile),
    ['library/props/a/prop.glb', 'library/props/a/prop.json'],
  );
});
