/**
 * The ONE Codex finder: detection and launch both call it, so what
 * Settings shows is what runs. It looks in every place a Codex can be, asks each copy for its version by running it,
 * and the highest version number wins, compared as numbers. A copy that will not start is skipped. Nothing is cached:
 * every detection and every persona start looks again, so a Codex that updated itself runs at the next start.
 *
 * The places, from the publisher's own installer (openai/codex `scripts/install/install.ps1` and `install.sh`):
 * - every `codex` the PATH answers, not only the first (an npm shim is unwrapped to its native payload);
 * - the visible install folder: `CODEX_INSTALL_DIR`, else `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` on Windows
 *   and `~/.local/bin` elsewhere;
 * - the release folders: `<CODEX_HOME or ~/.codex>/packages/standalone/{current,releases/*}/bin/codex`.
 * The user's saved pick (settings `cliInstalls.codex`) is never read here.
 */
import { execFile } from 'node:child_process';
import { access, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveAllPaths } from '../../path.js';
import { searchPathSettled } from '../../shellPath.js';
import { CLI_VERSION_ARGUMENT, CLI_VERSION_MAX_BYTES, CLI_VERSION_TIMEOUT_MS } from '../../versionArgs.js';

/** The copy Nakama runs, and the version it reported when asked. */
export interface CodexInstall { path: string; version: string }

export interface CodexFinderDeps {
  /** Every candidate file, in preference order for a tie (PATH first). */
  candidates?: () => Promise<string[]>;
  /** The copy's own `--version` answer, or null when it will not start or answers nothing readable. */
  probe?: (path: string) => Promise<string | null>;
}

const EXE = process.platform === 'win32' ? 'codex.exe' : 'codex';
/** A launcher script a package manager writes (`codex.cmd`), never run itself: resolve.ts shares this one pattern. */
export const SHIM = /\.(cmd|bat|ps1)$/i;

/** An npm shim's native payload, never running the shim; null when the installation holds none. */
export async function unwrapShim(path: string): Promise<string | null> {
  const root = dirname(await realpath(path));
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const triple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  for (const candidate of [join(root, 'codex.exe'),
      join(root, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', triple, 'bin', 'codex.exe'),
      join(root, 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', triple, 'bin', 'codex.exe'),
      join(root, 'node_modules', '@openai', 'codex', 'vendor', triple, 'bin', 'codex.exe'),
      join(root, 'node_modules', '@openai', 'codex', 'vendor', triple, 'codex', 'codex.exe')]) {
    try { await access(candidate); return await realpath(candidate); } catch { /* next payload in this installation */ }
  }
  return null;
}

const exists = (path: string) => access(path).then(() => true, () => false);

/** The publisher's places, read from the environment at each call (no machine path is written here). */
async function publisherCandidates(env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const home = env.USERPROFILE || env.HOME || homedir();
  const visible = env.CODEX_INSTALL_DIR || (process.platform === 'win32'
    ? env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin')
    : join(home, '.local', 'bin'));
  const standalone = join(env.CODEX_HOME || join(home, '.codex'), 'packages', 'standalone');
  const releases = await readdir(join(standalone, 'releases')).catch(() => [] as string[]);
  const all = [visible && join(visible, EXE), join(standalone, 'current', 'bin', EXE),
    ...releases.map((release) => join(standalone, 'releases', release, 'bin', EXE))].filter((p): p is string => !!p);
  const present = await Promise.all(all.map(exists));
  return all.filter((_, i) => present[i]);
}

/** Every Codex on this computer, PATH copies first, each real file once (a junction to a release counts once). */
export async function codexCandidates(): Promise<string[]> {
  await searchPathSettled();
  const onPath = await resolveAllPaths('codex').catch(() => [] as string[]);
  // A shim whose payload this finder does not know is dropped: it is never run, and never handed to cmd.exe.
  const unwrapped = (await Promise.all(onPath.map((p) => (SHIM.test(p) ? unwrapShim(p).catch(() => null) : p))))
    .filter((p): p is string => p !== null);
  const found: string[] = [];
  const seen = new Set<string>();
  for (const path of [...unwrapped, ...(await publisherCandidates())]) {
    const identity = (await realpath(path).catch(() => path)).toLowerCase();
    if (seen.has(identity)) continue;
    seen.add(identity);
    found.push(path);
  }
  return found;
}

/** Run the copy itself for its version, with no shell. */
export function probeCodexVersion(path: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(path, [CLI_VERSION_ARGUMENT], { encoding: 'utf8', timeout: CLI_VERSION_TIMEOUT_MS, maxBuffer: CLI_VERSION_MAX_BYTES, windowsHide: true, shell: false },
        (error, stdout) => resolve(error ? null : stdout.trim() || null));
    } catch { resolve(null); }
  });
}

type Rank = { numbers: [number, number, number]; release: boolean; label: string };

/** The version as numbers, read from what the copy printed (`codex-cli 0.175.0`); null when none is readable. */
export function versionRank(reported: string | null): Rank | null {
  if (!reported || /[\x00-\x08\x0b-\x1f\x7f]/.test(reported)) return null;
  const match = /(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?(?:\s|$)/.exec(reported);
  if (!match) return null;
  return { numbers: [Number(match[1]), Number(match[2]), Number(match[3])], release: match[4] === undefined, label: match[4] ?? '' };
}

/** Positive when a is newer: each part as a number, a release above a pre-release of the same numbers, and two
 *  pre-releases by their labels, with the numbers inside compared as numbers (alpha.10 above alpha.9). */
export function compareRank(a: Rank, b: Rank): number {
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i]! - b.numbers[i]!;
  if (a.release !== b.release) return Number(a.release) - Number(b.release);
  return a.label.localeCompare(b.label, undefined, { numeric: true });
}

/** The newest Codex that starts, or null when none does. A tie keeps the earlier candidate (PATH order). */
export async function findNewestCodex({ candidates = codexCandidates, probe = probeCodexVersion }: CodexFinderDeps = {}): Promise<CodexInstall | null> {
  const paths = await candidates().catch(() => [] as string[]);
  const reported = await Promise.all(paths.map((path) => probe(path).catch(() => null)));
  let best: { install: CodexInstall; rank: Rank } | null = null;
  paths.forEach((path, i) => {
    const version = reported[i] ?? null;
    const rank = versionRank(version);
    if (!rank || !version) return;
    if (!best || compareRank(rank, best.rank) > 0) best = { install: { path, version: version.trim() }, rank };
  });
  return (best as { install: CodexInstall } | null)?.install ?? null;
}
