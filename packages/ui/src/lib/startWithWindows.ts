import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './daemon.ts';

/**
 * Start with Windows (Settings → General → About and privacy). The truth is the Windows start list itself, read and
 * changed only through the shell's two commands (src-tauri/src/start_with_windows.rs); no daemon setting holds it.
 * Off until the user turns it on: the app never adds itself on its own.
 */

/** The default. Off: nothing is written until the user turns the switch on. */
export const START_WITH_WINDOWS_DEFAULT = false;

/** What the shell reads: on or off, and whether this build may change it (and why not). */
export interface StartWithWindows {
  on: boolean;
  allowed: boolean;
  reason: string | null;
}

export const ONLY_IN_THE_APP = 'Only the desktop app can start with Windows.';

/** The state as the row first shows it, before the shell answers. */
export const START_WITH_WINDOWS_UNREAD: StartWithWindows = { on: START_WITH_WINDOWS_DEFAULT, allowed: false, reason: null };

export async function readStartWithWindows(): Promise<StartWithWindows> {
  if (!isTauri()) return { on: START_WITH_WINDOWS_DEFAULT, allowed: false, reason: ONLY_IN_THE_APP };
  return invoke<StartWithWindows>('start_with_windows_get');
}

/** The user's choice. A refusal from the shell (a developer build) reaches the caller. */
export async function setStartWithWindows(on: boolean): Promise<StartWithWindows> {
  if (!isTauri()) throw new Error(ONLY_IN_THE_APP);
  return invoke<StartWithWindows>('start_with_windows_set', { on });
}
