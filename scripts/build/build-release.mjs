// pnpm build:release
// Builds the desktop app from this commit with a payload that is exactly this commit:
//   1. empties <target>/release/daemon (cargo's resource copy adds files but never removes old ones);
//   2. `tauri build --no-bundle`, whose beforeBuildCommand builds ui, contracts and daemon and runs the bundle
//      (scripts/build/bundle-daemon.mjs into build/desktop), then the shell build copies build/desktop in;
//   3. checks the payload equals build/desktop file for file, and exits 1 with the list if not;
//   4. prints the exe's path.
// <target> is CARGO_TARGET_DIR when set, else src-tauri/target.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export function targetDir(env, repoRoot) {
  return env.CARGO_TARGET_DIR ? resolve(env.CARGO_TARGET_DIR) : join(repoRoot, 'src-tauri', 'target');
}

export function payloadDir(target) {
  return join(target, 'release', 'daemon');
}

export function exePath(target, crateName) {
  return join(target, 'release', process.platform === 'win32' ? `${crateName}.exe` : crateName);
}

/** Empties the payload folder. The fence: `dir` must BE <target>/release/daemon, and not a link to elsewhere. */
export function emptyPayload(dir, target) {
  const want = resolve(payloadDir(target));
  if (resolve(dir) !== want) throw new Error(`build-release refuses to empty ${resolve(dir)}: only ${want} is emptied`);
  let entry = null;
  try { entry = lstatSync(want); } catch { /* not there yet */ }
  if (entry && (entry.isSymbolicLink() || !entry.isDirectory())) {
    throw new Error(`build-release refuses to empty ${want}: it is a link or a file, not the payload folder`);
  }
  rmSync(want, { recursive: true, force: true });
  mkdirSync(want, { recursive: true });
}

function files(root) {
  const found = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.set(relative(root, path).split(sep).join('/'), path);
    }
  };
  walk(root);
  return found;
}

function sameBytes(a, b) {
  if (statSync(a).size !== statSync(b).size) return false;
  return readFileSync(a).equals(readFileSync(b));
}

/** The payload against the bundle: `ok` when they hold the same files with the same bytes; `lines` names each fault, sorted. */
export function payloadParity(source, payload) {
  const want = files(source);
  const have = files(payload);
  const lines = [];
  for (const [rel, path] of have) {
    if (!want.has(rel)) lines.push([rel, `only in the payload: ${rel}`]);
    else if (!sameBytes(want.get(rel), path)) lines.push([rel, `differs: ${rel}`]);
  }
  for (const rel of want.keys()) if (!have.has(rel)) lines.push([rel, `missing from the payload: ${rel}`]);
  lines.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  return { ok: lines.length === 0, files: have.size, lines: lines.map(([, line]) => line) };
}

function crateName(repoRoot) {
  const toml = readFileSync(join(repoRoot, 'src-tauri', 'Cargo.toml'), 'utf8');
  const name = /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
  if (!name) throw new Error('build-release: no [package] name in src-tauri/Cargo.toml');
  return name;
}

function main() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const target = targetDir(process.env, repoRoot);
  const payload = payloadDir(target);
  const source = join(repoRoot, 'build', 'desktop');

  console.log(`build-release: emptying ${payload}`);
  emptyPayload(payload, target);

  // One fixed command string: pnpm is a .cmd shim on Windows, so it runs through the shell, and no argument is user input.
  const build = spawnSync('pnpm tauri build --no-bundle', { cwd: repoRoot, stdio: 'inherit', shell: true });
  if (build.error) { console.error(`build-release: ${build.error.message}`); return 1; }
  if (build.status !== 0) { console.error(`build-release: tauri build exited ${build.status}`); return build.status ?? 1; }

  const parity = payloadParity(source, payload);
  if (!parity.ok) {
    console.error(`build-release: the payload is not build/desktop (${parity.lines.length} fault(s)):`);
    for (const line of parity.lines) console.error(`  ${line}`);
    console.error('Run pnpm build:release again; it empties the payload first. If it stays red, report the list.');
    return 1;
  }
  console.log(`build-release: parity ok, ${parity.files} files in ${payload}`);
  // bundle-daemon.mjs stamps the commit only from a clean tree; without the stamp the app reports its commit as "dev".
  if (!existsSync(join(payload, 'packages', 'daemon', 'dist', 'build-commit.json'))) {
    console.warn('build-release: NOT stamped: the tree had uncommitted changes, so the app reports its commit as "dev".');
  }
  console.log(`build-release: the app is ${exePath(target, crateName(repoRoot))}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
