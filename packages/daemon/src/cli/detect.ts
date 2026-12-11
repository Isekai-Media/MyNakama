import { resolvePath } from './path.js';
import { providerFor } from './providers/registry.js';
import type { CliDetectResult } from '@nakama/contracts/cli';

export async function detectCli(command: string): Promise<CliDetectResult> {
  const trimmed = command.trim();
  if (!trimmed) {
    return { command: trimmed, available: false, path: null };
  }
  try {
    const path = await (providerFor(trimmed)?.resolve(trimmed) ?? resolvePath(trimmed));
    return { command: trimmed, available: typeof path === 'string', path: path ?? null };
  } catch {
    return { command: trimmed, available: false, path: null };
  }
}
