/**
 * Two settings rules of the brain topology, applied wherever settings are read
 * or written (load.ts, the store's constructor and its patch):
 *
 * - THE HELPER LOCK (ruling 3). A helper CLI (Chat, Data Scientist) never has tools, on any CLI, and no
 *   setting gives it one. `security.chatCliSafeMode` was the one switch that could; it is now always true. A file
 *   or a patch that says `false` is read as true, never an error, so an old settings file still loads.
 * - THE RETIRED KEYS (`RETIRED_SETTINGS_KEYS`): dropped on read, never an error.
 */
import { RETIRED_SETTINGS_KEYS } from '@nakama/contracts/settings';
import type { NakamaSettings } from './types.js';

/** The security block with the helper lock on, whatever it said. The layer's channels are kept as they are. */
export function lockHelperSafeMode(security: Partial<Omit<NakamaSettings['security'], 'chatCliSafeMode'>> & { chatCliSafeMode?: unknown }): NakamaSettings['security'] {
  return { ...security, chatCliSafeMode: true };
}

/** A copy of a settings object without the keys the brain topology retired. */
export function withoutRetiredKeys<T extends object>(settings: T): T {
  const kept: Record<string, unknown> = { ...(settings as Record<string, unknown>) };
  for (const key of RETIRED_SETTINGS_KEYS) delete kept[key];
  return kept as T;
}
