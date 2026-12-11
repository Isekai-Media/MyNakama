// pnpm build:installer [-- extra tauri build args]    the Windows installer (NSIS)
// pnpm build:desktop [-- extra tauri build args]      every bundle tauri.conf.json names (this script with --desktop)
// Builds the Windows installer (NSIS, per user; BUILD_INSTRUCTIONS.md § The Windows installer) with no
// path from the build machine inside, from a payload that is exactly this commit:
//   1. empties <target>/release/daemon through build-release.mjs's fence (cargo's resource copy adds files
//      but never removes old ones, so a stale file from an old build would ride into the installer);
//   2. runs `tauri build`, with Rust's dependency source paths remapped to neutral names (`cargo`, `nakama`)
//      for this build only, since Rust embeds them in its panic messages;
//   3. checks the payload equals build/desktop file for file, and exits 1 with the list if not.
// The installer packs bundle.resources from build/desktop itself; the payload is the copy beside the built app
// (src-tauri/build.rs places it), and a red parity means that build is not this commit: do not ship it.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyPayload, payloadDir, payloadParity, targetDir } from './build-release.mjs';

const DESKTOP_FLAG = '--desktop';

export function remapFlags({ cargoHome, repoRoot }) {
  return [`--remap-path-prefix=${cargoHome}=cargo`, `--remap-path-prefix=${repoRoot}=nakama`];
}

/** The build's environment: RUSTFLAGS gains the remaps (any flags already set are kept, first). */
export function installerEnv(env, { home, repoRoot }) {
  const cargoHome = env.CARGO_HOME || join(home, '.cargo');
  const flags = [env.RUSTFLAGS, ...remapFlags({ cargoHome, repoRoot })].filter(Boolean).join(' ');
  return { ...env, RUSTFLAGS: flags };
}

/** The pnpm arguments: NSIS only, unless --desktop asks for every configured bundle. Other args pass through. */
export function tauriArgs(argv) {
  const desktop = argv.includes(DESKTOP_FLAG);
  const rest = argv.filter((a) => a !== DESKTOP_FLAG);
  return ['tauri', 'build', ...(desktop ? [] : ['--bundles', 'nsis']), ...rest];
}

/** Empty, build, check. Returns the exit code. `spawn(args, { cwd, env })` returns `{ status, error? }`. */
export function runInstallerBuild({ repoRoot, env, home, argv, spawn, out = console }) {
  const target = targetDir(env, repoRoot);
  const payload = payloadDir(target);
  out.log(`build-installer: emptying ${payload}`);
  emptyPayload(payload, target);

  const build = spawn(tauriArgs(argv), { cwd: repoRoot, env: installerEnv(env, { home, repoRoot }) });
  if (build.error) { out.error(`build-installer: ${build.error.message}`); return 1; }
  if (build.status !== 0) { out.error(`build-installer: tauri build exited ${build.status}`); return build.status ?? 1; }

  const parity = payloadParity(join(repoRoot, 'build', 'desktop'), payload);
  if (!parity.ok) {
    out.error(`build-installer: the payload is not build/desktop (${parity.lines.length} fault(s)); do not ship this installer:`);
    for (const line of parity.lines) out.error(`  ${line}`);
    out.error('Run the build again; it empties the payload first. If it stays red, report the list.');
    return 1;
  }
  out.log(`build-installer: parity ok, ${parity.files} files in ${payload}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  // pnpm is a .cmd shim on Windows, so it runs through the shell there.
  const spawn = (args, opts) => spawnSync('pnpm', args, { ...opts, stdio: 'inherit', shell: process.platform === 'win32' });
  process.exitCode = runInstallerBuild({ repoRoot, env: process.env, home: homedir(), argv: process.argv.slice(2), spawn });
}
