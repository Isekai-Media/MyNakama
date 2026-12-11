import { resolvePath } from '../../path.js';
import { findNewestCodex, SHIM, unwrapShim, type CodexFinderDeps } from './installs.js';

/** The Codex a persona runs. A bare `codex` is the newest copy on this computer that starts (installs.ts: the same
 *  finder detection shows), looked up again at every start, never the user's saved pick. An explicit path is that
 *  file, with an npm shim unwrapped to its native payload for the shell-free turn transport. */
export async function resolveCodex(command = 'codex', deps?: CodexFinderDeps): Promise<string | null> {
  if (!/[\\/]/.test(command)) return (await findNewestCodex(deps))?.path ?? null;
  const path = await resolvePath(command);
  if (!path || !SHIM.test(path)) return path;
  return unwrapShim(path);
}
