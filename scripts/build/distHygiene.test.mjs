// node --test scripts/build/distHygiene.test.mjs
// A build ships only what it emitted (a stale dist file from an old folder layout never rides along), and the payload
// carries no sourceMappingURL footer, because the bundle drops the maps those footers point at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanDist, stripMapFooter, stripMapFooters } from './distHygiene.mjs';

function scratch() {
  return mkdtempSync(join(tmpdir(), 'nakama-dist-hygiene-'));
}

test('stripMapFooter drops a trailing JS footer and keeps the code', () => {
  assert.equal(stripMapFooter('export const a = 1;\n//# sourceMappingURL=a.js.map'), 'export const a = 1;\n');
  assert.equal(stripMapFooter('export const a = 1;\r\n//# sourceMappingURL=a.js.map\r\n'), 'export const a = 1;\r\n');
});

test('stripMapFooter drops a trailing CSS footer', () => {
  assert.equal(stripMapFooter('a{color:red}\n/*# sourceMappingURL=a.css.map */\n'), 'a{color:red}\n');
});

test('stripMapFooter leaves a file with no footer, and a footer-like string mid-file, untouched', () => {
  const plain = 'export const a = 1;\n';
  assert.equal(stripMapFooter(plain), plain);
  const inside = 'const s = "//# sourceMappingURL=x.js.map";\nexport { s };\n';
  assert.equal(stripMapFooter(inside), inside);
});

test('stripMapFooters rewrites every .js, .mjs and .css under a folder and counts them', () => {
  const root = scratch();
  try {
    mkdirSync(join(root, 'deep'), { recursive: true });
    writeFileSync(join(root, 'a.js'), 'x;\n//# sourceMappingURL=a.js.map');
    writeFileSync(join(root, 'deep', 'b.mjs'), 'y;\n//# sourceMappingURL=b.mjs.map\n');
    writeFileSync(join(root, 'deep', 'c.css'), 'p{}\n/*# sourceMappingURL=c.css.map */');
    writeFileSync(join(root, 'deep', 'd.js'), 'z;\n');
    writeFileSync(join(root, 'e.json'), '{"x":"//# sourceMappingURL=e"}');
    assert.equal(stripMapFooters(root), 3);
    assert.equal(readFileSync(join(root, 'a.js'), 'utf8'), 'x;\n');
    assert.equal(readFileSync(join(root, 'deep', 'b.mjs'), 'utf8'), 'y;\n');
    assert.equal(readFileSync(join(root, 'deep', 'c.css'), 'utf8'), 'p{}\n');
    assert.equal(readFileSync(join(root, 'e.json'), 'utf8'), '{"x":"//# sourceMappingURL=e"}');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('cleanDist removes a package dist with stale files in subfolders', () => {
  const root = scratch();
  try {
    writeFileSync(join(root, 'package.json'), '{}');
    mkdirSync(join(root, 'dist', 'oldFolder'), { recursive: true });
    writeFileSync(join(root, 'dist', 'stale.js'), '');
    writeFileSync(join(root, 'dist', 'oldFolder', 'stale.js'), '');
    cleanDist(root);
    assert.equal(existsSync(join(root, 'dist')), false);
    cleanDist(root); // a package with no dist yet is fine
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('cleanDist refuses a folder that is not a package', () => {
  const root = scratch();
  try {
    mkdirSync(join(root, 'dist'));
    assert.throws(() => cleanDist(root), /not a package/);
    assert.equal(existsSync(join(root, 'dist')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
