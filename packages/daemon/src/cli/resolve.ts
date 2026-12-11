import { extname } from 'node:path';
import { resolvePath } from './path.js';
import { providerFor } from './providers/registry.js';

interface ResolvedSpawn {
  /** Absolute path of the executable node-pty will run. */
  command: string;
  /** Final argv, after any cmd.exe wrapping. */
  args: string[];
  /** Original requested command — surfaced in errors. */
  requested: string;
}

/**
 * Windows quirk: node-pty refuses bare exe names — it needs an absolute path.
 * On top of that, npm-installed CLIs land as `.cmd`/`.bat` shims that aren't
 * directly executable; they must be run through `cmd.exe /c`. This helper
 * walks PATH once and wraps `.cmd`/`.bat` calls appropriately.
 *
 * macOS/Linux: nearly a no-op — `which` still resolves the absolute path.
 */
export async function resolveSpawn(command: string, args: string[]): Promise<ResolvedSpawn> {
  const trimmed = command.trim();
  if (!trimmed) {
    throw new Error('cli.command is empty — set one in the persona editor');
  }

  const resolved = await (providerFor(trimmed)?.resolve(trimmed) ?? resolvePath(trimmed));
  if (!resolved) {
    throw new Error(`'${trimmed}' not found on PATH — install it or fix the command`);
  }

  if (process.platform === 'win32') {
    const ext = extname(resolved).toLowerCase();
    if (ext === '.cmd' || ext === '.bat') {
      const cmdExe = process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe';
      return { command: cmdExe, args: ['/c', resolved, ...args], requested: trimmed };
    }
  }

  return { command: resolved, args, requested: trimmed };
}
