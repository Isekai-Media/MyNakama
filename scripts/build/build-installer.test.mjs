// node --test scripts/build/build-installer.test.mjs
// The installer carries no path from the build machine: Rust embeds dependency source paths in
// its panic messages, so the Cargo home and the repo are remapped to neutral names. And it is
// filled from an empty payload and checked for parity after, like build:release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { payloadDir } from './build-release.mjs';
import { installerEnv, remapFlags, runInstallerBuild, tauriArgs } from './build-installer.mjs';

test('the Cargo home and the repo become neutral names', () => {
  assert.deepEqual(remapFlags({ cargoHome: 'C:\\Users\\someone\\.cargo', repoRoot: 'D:\\work\\Nakama' }), [
    '--remap-path-prefix=C:\\Users\\someone\\.cargo=cargo',
    '--remap-path-prefix=D:\\work\\Nakama=nakama',
  ]);
});

test('the Cargo home comes from CARGO_HOME, else the home folder; flags already set are kept', () => {
  const env = installerEnv({ CARGO_HOME: 'E:\\cargo', RUSTFLAGS: '-Dwarnings' }, { home: 'C:\\Users\\x', repoRoot: 'D:\\n' });
  assert.equal(env.RUSTFLAGS, '-Dwarnings --remap-path-prefix=E:\\cargo=cargo --remap-path-prefix=D:\\n=nakama');
  const fallback = installerEnv({}, { home: 'C:\\Users\\x', repoRoot: 'D:\\n' });
  assert.match(fallback.RUSTFLAGS, /^--remap-path-prefix=C:\\Users\\x\\\.cargo=cargo /);
});

test('the build machine is never in the flags as anything but the left-hand side of a remap', () => {
  const flags = installerEnv({}, { home: 'C:\\Users\\builder', repoRoot: 'C:\\Users\\builder\\src\\Nakama' }).RUSTFLAGS.split(' ');
  for (const f of flags) assert.match(f, /^--remap-path-prefix=.+=(cargo|nakama)$/);
});

// The installer and the desktop build are filled from an empty payload, like build:release, and
// checked for parity after: cargo's resource copy adds files but never removes old ones.
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nakama-build-installer-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root, rel, body = 'x') {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

/** A repo with build/desktop holding `bundle`, and a target whose payload holds a stale file from an old build. */
function stage(t, bundle = { 'packages/daemon/dist/index.js': 'new' }) {
  const repoRoot = join(scratch(t), 'repo');
  for (const [rel, body] of Object.entries(bundle)) write(join(repoRoot, 'build', 'desktop'), rel, body);
  const target = join(repoRoot, 'src-tauri', 'target');
  write(payloadDir(target), 'packages/daemon/dist/stale-old-build.js', 'old');
  return { repoRoot, target, payload: payloadDir(target) };
}

/** A fake tauri build: records what the payload held when it started, then copies build/desktop in (adding, never removing). */
function fakeTauri({ repoRoot, payload }, { status = 0, extra = {} } = {}) {
  const calls = [];
  const spawn = (args, opts) => {
    calls.push({ args, env: opts.env, payloadAtStart: existsSync(payload) ? readdirSync(payload, { recursive: true }) : null });
    const source = join(repoRoot, 'build', 'desktop');
    for (const rel of readdirSync(source, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
      const from = join(rel.parentPath ?? rel.path, rel.name);
      write(payload, from.slice(source.length + 1), readFileSync(from, 'utf8'));
    }
    for (const [rel, body] of Object.entries(extra)) write(payload, rel, body);
    return { status };
  };
  return { spawn, calls };
}

const quiet = { log() {}, error() {}, warn() {} };

test('the installer is NSIS by default; --desktop builds every configured bundle; other args pass through', () => {
  assert.deepEqual(tauriArgs([]), ['tauri', 'build', '--bundles', 'nsis']);
  assert.deepEqual(tauriArgs(['--verbose']), ['tauri', 'build', '--bundles', 'nsis', '--verbose']);
  assert.deepEqual(tauriArgs(['--desktop']), ['tauri', 'build']);
  assert.deepEqual(tauriArgs(['--desktop', '--config', 'src-tauri/tauri.offline.conf.json']), ['tauri', 'build', '--config', 'src-tauri/tauri.offline.conf.json']);
});

test('the payload is emptied before tauri build runs, so no stale file reaches the installer', (t) => {
  const s = stage(t);
  const tauri = fakeTauri(s);
  const code = runInstallerBuild({ repoRoot: s.repoRoot, env: {}, home: 'C:\\Users\\x', argv: [], spawn: tauri.spawn, out: quiet });
  assert.equal(code, 0);
  assert.equal(tauri.calls.length, 1);
  assert.deepEqual(tauri.calls[0].payloadAtStart, [], 'the payload was not empty when tauri build started');
  assert.ok(!existsSync(join(s.payload, 'packages', 'daemon', 'dist', 'stale-old-build.js')));
  assert.match(tauri.calls[0].env.RUSTFLAGS, /--remap-path-prefix=.+=nakama/);
});

test('the payload under CARGO_TARGET_DIR is the one emptied when it is set', (t) => {
  const s = stage(t);
  const other = join(dirname(s.repoRoot), 'cargo-target');
  write(payloadDir(other), 'stale.js', 'old');
  const tauri = fakeTauri({ repoRoot: s.repoRoot, payload: payloadDir(other) });
  const code = runInstallerBuild({ repoRoot: s.repoRoot, env: { CARGO_TARGET_DIR: other }, home: 'C:\\Users\\x', argv: [], spawn: tauri.spawn, out: quiet });
  assert.equal(code, 0);
  assert.deepEqual(tauri.calls[0].payloadAtStart, []);
  assert.ok(existsSync(join(s.payload, 'packages', 'daemon', 'dist', 'stale-old-build.js')), 'the unused default target was touched');
});

test('a red parity after the build exits non-zero and names the fault', (t) => {
  const s = stage(t);
  const tauri = fakeTauri(s, { extra: { 'library/props/ghost.json': '{}' } });
  const errors = [];
  const code = runInstallerBuild({ repoRoot: s.repoRoot, env: {}, home: 'C:\\Users\\x', argv: [], spawn: tauri.spawn, out: { ...quiet, error: (l) => errors.push(l) } });
  assert.equal(code, 1);
  assert.ok(errors.some((l) => l.includes('only in the payload: library/props/ghost.json')), errors.join('\n'));
});

test('a failed tauri build exits with its status, and parity is not claimed', (t) => {
  const s = stage(t);
  const tauri = fakeTauri(s, { status: 3 });
  const logs = [];
  const code = runInstallerBuild({ repoRoot: s.repoRoot, env: {}, home: 'C:\\Users\\x', argv: [], spawn: tauri.spawn, out: { ...quiet, log: (l) => logs.push(l) } });
  assert.equal(code, 3);
  assert.ok(!logs.some((l) => /parity ok/.test(l)));
});

test('the fence still holds: a payload that is a file, not a folder, stops the build before tauri runs', (t) => {
  const s = stage(t);
  rmSync(s.payload, { recursive: true, force: true });
  write(join(s.target, 'release'), 'daemon', 'not a folder');
  const tauri = fakeTauri(s);
  assert.throws(() => runInstallerBuild({ repoRoot: s.repoRoot, env: {}, home: 'C:\\Users\\x', argv: [], spawn: tauri.spawn, out: quiet }), /refus/i);
  assert.equal(tauri.calls.length, 0);
});

// build.rs copies the bundle resources beside the app when cargo's build-dir layout puts tauri-build's own copy
// one folder too deep; its list must be the bundle.resources map of tauri.conf.json, entry for entry.
test('build.rs copies exactly the folders tauri.conf.json bundles as resources', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const conf = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const buildRs = readFileSync(join(root, 'src-tauri', 'build.rs'), 'utf8');
  const list = /const RESOURCE_DIRS: &\[\(&str, &str\)\] = &\[([^\]]*)\];/.exec(buildRs)?.[1];
  assert.ok(list, 'build.rs declares RESOURCE_DIRS');
  const fromBuildRs = Object.fromEntries([...list.matchAll(/\("([^"]+)",\s*"([^"]+)"\)/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(fromBuildRs, conf.bundle.resources);
});
