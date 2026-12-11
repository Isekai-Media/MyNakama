import { execFile } from 'node:child_process';
import { resolveSpawn } from './resolve.js';
import { CLI_VERSION_ARGUMENT, CLI_VERSION_MAX_BYTES, CLI_VERSION_TIMEOUT_MS } from './versionArgs.js';

export { CLI_VERSION_ARGUMENT, CLI_VERSION_MAX_BYTES, CLI_VERSION_TIMEOUT_MS } from './versionArgs.js';

/** Retain the complete version identity; ambiguous output never certifies a CLI. */
function versionIdentity(output: string): string | null {
  const value = output.trim();
  if (!value || /[\x00-\x1f\x7f]/.test(value)) return null;
  return /(?:^|\s)v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?(?:\s|$)/.test(value) ? value : null;
}

/** Version discovery runs no persona prompt and never changes the CLI's update policy. */
export async function readCliVersion(command: string): Promise<string | null> {
  try {
    const resolved = await resolveSpawn(command, [CLI_VERSION_ARGUMENT]);
    return await new Promise(resolve => {
      execFile(resolved.command, resolved.args, {
        encoding: 'utf8',
        timeout: CLI_VERSION_TIMEOUT_MS,
        maxBuffer: CLI_VERSION_MAX_BYTES,
        windowsHide: true,
        shell: false,
      }, (error, stdout, stderr) => {
        resolve(error || stderr.trim() ? null : versionIdentity(stdout));
      });
    });
  } catch {
    return null;
  }
}
