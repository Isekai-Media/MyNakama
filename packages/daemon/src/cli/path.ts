import { realpath } from 'node:fs/promises';
import { delimiter, resolve } from 'node:path';
import which from 'which';
import { searchPathSettled } from './shellPath.js';

/** The install the user chose for a command, when it is not the PATH-first one (cli/companion). */
const preferred = new Map<string, string>();

/** Choose one install of a command over the PATH-first one; null returns to PATH order. */
export function preferInstall(command: string, path: string | null): void {
  if (path) preferred.set(command, path); else preferred.delete(command);
}

/** A chosen install that still exists on disk, whether or not its folder is still on PATH: the
 *  ONE rule detection (cli/companion) and launch (resolvePath) both follow. The user chose it,
 *  so it keeps running until the file itself is gone; then PATH order decides again. */
export async function retainedInstall(chosen: string | undefined): Promise<string | null> {
  return chosen ? which(chosen, { nothrow: true }) : null;
}

function searchDirectories(): string[] {
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((entry) => entry.replace(/^"(.*)"$/, '$1'));
}

/** Every install of a command on PATH, in PATH order, each real file once. A directory gives
 *  its first PATHEXT match, exactly as a shell would run it. */
export async function resolveAllPaths(command: string): Promise<string[]> {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const directory of searchDirectories()) {
    const path = await which(resolve(directory, command), { nothrow: true });
    if (!path) continue;
    const identity = (await realpath(path).catch(() => path)).toLowerCase();
    if (seen.has(identity)) continue;
    seen.add(identity);
    found.push(path);
  }
  return found;
}

/** Search PATH in order, including shims. Unlike which's bare-name Windows
 * search, an unlisted working directory never gets an implicit first turn.
 * A chosen install that still exists wins over PATH order. A bare name waits
 * for the shell PATH being read (cli/shellPath), so it finds what a shell would. */
export async function resolvePath(command: string): Promise<string | null> {
  if (/[\\/]/.test(command)) return which(command, { nothrow: true });
  await searchPathSettled();
  const kept = await retainedInstall(preferred.get(command));
  if (kept) return kept;
  for (const directory of searchDirectories()) {
    const found = await which(resolve(directory, command), { nothrow: true });
    if (found) return found;
  }
  return null;
}
