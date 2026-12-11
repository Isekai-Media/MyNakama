import { access, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolvePath } from '../../path.js';

/** PATH selects the installation. A shim may use only its own native sibling;
 * never search a known install directory or skip ahead to a different installation. */
export async function resolveGrok(command = 'grok'): Promise<string | null> {
  const path = await resolvePath(command);
  if (!path || !/\.(cmd|bat|ps1)$/i.test(path)) return path;
  const exe = process.platform === 'win32' ? 'grok.exe' : 'grok';
  const native = join(dirname(await realpath(path)), exe);
  try { await access(native); return await realpath(native); } catch { return null; }
}
