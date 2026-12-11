import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './daemon.ts';

/**
 * Who runs the daemon this window talks to, as the desktop shell knows it (`daemon_owner`):
 * - `owned`: the app spawned it, and quitting stops it with its whole tree;
 * - `attached`: it was already running, so quitting leaves it (Settings offers to stop it);
 * - `none`: the shell runs no daemon of its own;
 * - `unknown`: no shell (a plain browser) or a shell too old to say.
 */
export type DaemonOwner = 'owned' | 'attached' | 'none' | 'unknown';

const OWNERS: readonly DaemonOwner[] = ['owned', 'attached', 'none'];

export async function readDaemonOwner(ask: (cmd: string) => Promise<unknown> = invoke, inShell: boolean = isTauri()): Promise<DaemonOwner> {
  if (!inShell) return 'unknown';
  try {
    const owner = await ask('daemon_owner');
    return OWNERS.includes(owner as DaemonOwner) ? (owner as DaemonOwner) : 'unknown';
  } catch {
    return 'unknown';
  }
}
