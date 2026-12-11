// node --test scripts/build/build-release.test.mjs
// The release recipe empties the payload folder (and only that folder) before the shell build, and a
// parity check proves the payload is build/desktop file for file afterwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { emptyPayload, exePath, payloadDir, payloadParity, targetDir } from './build-release.mjs';

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nakama-build-release-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root, rel, body = 'x') {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

test('the target is CARGO_TARGET_DIR when set, else src-tauri/target; the payload is <target>/release/daemon', () => {
  const repo = join('D:', 'work', 'Nakama');
  assert.equal(targetDir({}, repo), join(repo, 'src-tauri', 'target'));
  assert.equal(targetDir({ CARGO_TARGET_DIR: join('E:', 'cargo-target') }, repo), join('E:', 'cargo-target'));
  assert.equal(payloadDir(join('E:', 't')), join('E:', 't', 'release', 'daemon'));
  assert.equal(exePath(join('E:', 't'), 'nakama'), join('E:', 't', 'release', process.platform === 'win32' ? 'nakama.exe' : 'nakama'));
});

test('emptying removes every stale entry and leaves the payload folder empty, and nothing beside it', (t) => {
  const target = scratch(t);
  const payload = payloadDir(target);
  write(payload, 'library/props/ball/prop.json');
  write(payload, 'packages/daemon/dist/secureKeyStore.js');
  write(target, 'release/nakama.exe', 'exe');
  write(target, 'release/build/keep.txt');
  emptyPayload(payload, target);
  assert.deepEqual(readdirSync(payload), []);
  assert.ok(existsSync(join(target, 'release', 'nakama.exe')));
  assert.ok(existsSync(join(target, 'release', 'build', 'keep.txt')));
});

test('emptying a payload folder that does not exist yet makes it, empty', (t) => {
  const target = scratch(t);
  emptyPayload(payloadDir(target), target);
  assert.deepEqual(readdirSync(payloadDir(target)), []);
});

test('the fence refuses any path that is not <target>/release/daemon, and touches nothing', (t) => {
  const target = scratch(t);
  write(target, 'release/nakama.exe', 'exe');
  write(target, 'release/daemon/a.js');
  for (const wrong of [target, join(target, 'release'), join(target, 'release', 'daemon', '..'), join(target, 'release', 'daemon', 'packages'), join(target, 'debug', 'daemon'), join(target, 'release', 'daemon2')]) {
    assert.throws(() => emptyPayload(wrong, target), /refus/i, wrong);
  }
  assert.ok(existsSync(join(target, 'release', 'nakama.exe')));
  assert.ok(existsSync(join(target, 'release', 'daemon', 'a.js')));
});

test('the fence refuses a payload folder that is a link to somewhere else', (t) => {
  const target = scratch(t);
  const elsewhere = join(target, 'elsewhere');
  write(elsewhere, 'precious.txt');
  mkdirSync(join(target, 'release'), { recursive: true });
  try { symlinkSync(elsewhere, payloadDir(target), 'junction'); } catch { t.skip('links cannot be made here'); return; }
  assert.throws(() => emptyPayload(payloadDir(target), target), /refus/i);
  assert.ok(existsSync(join(elsewhere, 'precious.txt')));
});

test('parity is green when the payload equals the source file for file', (t) => {
  const root = scratch(t);
  const source = join(root, 'build', 'desktop');
  const payload = join(root, 'target', 'release', 'daemon');
  for (const dir of [source, payload]) { write(dir, 'node.exe', 'bin'); write(dir, 'packages/daemon/dist/index.js', 'main'); }
  const result = payloadParity(source, payload);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines, []);
  assert.equal(result.files, 2);
});

test('parity is red on a planted extra file, a missing file and a changed file, and names each', (t) => {
  const root = scratch(t);
  const source = join(root, 'build', 'desktop');
  const payload = join(root, 'target', 'release', 'daemon');
  for (const dir of [source, payload]) write(dir, 'packages/daemon/dist/index.js', 'main');
  write(payload, 'library/props/ball/prop.json');
  write(source, 'packages/ui/dist/index.html');
  write(source, 'node.exe', 'new');
  write(payload, 'node.exe', 'old');
  const result = payloadParity(source, payload);
  assert.equal(result.ok, false);
  assert.deepEqual(result.lines, [
    'only in the payload: library/props/ball/prop.json',
    'differs: node.exe',
    'missing from the payload: packages/ui/dist/index.html',
  ]);
});
