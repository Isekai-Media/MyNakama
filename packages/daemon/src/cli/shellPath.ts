/**
 * The search PATH is the one the user's own shell runs. A desktop app started from the shell's
 * launcher inherits the login environment only; anything a shell profile adds (a Node version
 * manager's folder, for one) exists in no other place. So detection asks the shell once: it starts
 * the user's shell with its profile, reads the PATH it prints between two markers, and puts those
 * entries ahead of the daemon's own. No folder is ever named here.
 */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { delimiter } from 'node:path';
import which from 'which';

export const PATH_MARKER = '<<nakama-path>>';
const SHELL_TIMEOUT_MS = 15_000;
const SHELL_MAX_BYTES = 256 * 1024;

interface ShellCommand { file: string; args: string[] }

interface ShellPathDeps {
  env?: NodeJS.ProcessEnv;
  /** The shells to ask, most likely first. */
  shells?: () => Promise<ShellCommand[]>;
  run?: (shell: ShellCommand) => Promise<string>;
  /** The real folder an entry points at; null when it does not exist. */
  real?: (directory: string) => Promise<string | null>;
}

/** The PATH printed between the markers; profile banners and warnings around it are ignored. */
export function parseShellPath(output: string): string[] | null {
  const start = output.indexOf(PATH_MARKER);
  const end = start < 0 ? -1 : output.indexOf(PATH_MARKER, start + PATH_MARKER.length);
  if (end < 0) return null;
  const entries = output.slice(start + PATH_MARKER.length, end).split(delimiter).map((e) => e.trim()).filter(Boolean);
  return entries.length ? entries : null;
}

const identity = (entry: string, platform: NodeJS.Platform): string => {
  const trimmed = entry.replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '');
  return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
};

/** Shell entries first, in the shell's order, then the daemon entries the shell did not list. */
export function mergeSearchPath(shell: readonly string[], own: readonly string[], platform: NodeJS.Platform = process.platform): string[] {
  const seen = new Set<string>();
  return [...shell, ...own].filter((entry) => {
    const key = identity(entry, platform);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function userShells(): Promise<ShellCommand[]> {
  if (process.platform === 'win32') {
    // The profile loads by default. The PATH is written with no newline so nothing can split it.
    const args = ['-NoLogo', '-NonInteractive', '-Command', `[Console]::Out.Write('${PATH_MARKER}' + $env:PATH + '${PATH_MARKER}')`];
    const found = await Promise.all(['pwsh', 'powershell'].map((name) => which(name, { nothrow: true })));
    return found.filter((file): file is string => !!file).map((file) => ({ file, args }));
  }
  const shell = process.env.SHELL;
  return shell ? [{ file: shell, args: ['-ilc', `printf '%s' "${PATH_MARKER}$PATH${PATH_MARKER}"`] }] : [];
}

function runShell(shell: ShellCommand): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(shell.file, shell.args, { encoding: 'utf8', timeout: SHELL_TIMEOUT_MS, maxBuffer: SHELL_MAX_BYTES, windowsHide: true, shell: false },
      (error, stdout) => (parseShellPath(stdout) ? resolve(stdout) : reject(error ?? new Error('the shell printed no PATH'))));
  });
}

/** The daemon's PATH as it was inherited, so each read starts from it and nothing piles up. */
const inherited = new WeakMap<NodeJS.ProcessEnv, string>();

/** The read of the shell PATH in flight for each environment, so a launch can wait for it. */
const reading = new WeakMap<NodeJS.ProcessEnv, Promise<unknown>>();

/**
 * Read the user's shell PATH and search it first from now on (this process and every CLI it
 * starts). Returns where the search PATH came from: 'daemon' means no shell answered and the
 * inherited PATH is unchanged.
 */
export function adoptShellPath(deps: ShellPathDeps = {}): Promise<'shell' | 'daemon'> {
  const read = readShellPath(deps);
  reading.set(deps.env ?? process.env, read.catch(() => undefined));
  return read;
}

/**
 * Settles once the latest read of the shell PATH has landed, at once when none was started. A bare
 * command name is resolved only after it (cli/path): the boot's read is not awaited by anyone else, and
 * a CLI resolved before it lands gets the inherited PATH's install, not the one the user's shell runs
 * (2026-12-01: a standalone Codex 0.153.2 ahead of the shell's npm 0.167.0 killed the Brain at start).
 */
export async function searchPathSettled(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await reading.get(env);
}

async function readShellPath({ env = process.env, shells = userShells, run = runShell,
  real = (directory) => realpath(directory).catch(() => null) }: ShellPathDeps): Promise<'shell' | 'daemon'> {
  if (!inherited.has(env)) inherited.set(env, env.PATH ?? '');
  const own = inherited.get(env)!.split(delimiter).filter(Boolean);
  for (const shell of await shells().catch(() => [])) {
    const entries = parseShellPath(await run(shell).catch(() => ''));
    if (!entries) continue;
    // An entry only the shell has (a version manager's per-shell link) is replaced by the real
    // folder it points at, which outlives the shell that was asked. An entry the daemon inherited
    // too is kept as the user wrote it.
    const known = new Set(own.map((entry) => identity(entry, process.platform)));
    const resolved = (await Promise.all(entries.map((entry) =>
      known.has(identity(entry, process.platform)) ? entry : real(entry.replace(/^"(.*)"$/, '$1'))))).filter((e): e is string => !!e);
    env.PATH = mergeSearchPath(resolved, own).join(delimiter);
    return 'shell';
  }
  env.PATH = own.join(delimiter);
  return 'daemon';
}
