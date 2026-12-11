/**
 * The in-app update: a check some seconds after the main window starts, an "update available" phase
 * with the new version and its notes, one install on the user's click, and a plain failure that leaves
 * the running version as it is. The shell does the work (download, signature check, install, relaunch);
 * this store only follows it.
 */
import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';

/** How long after the window starts the check waits, so it never competes with the start itself. */
export const UPDATE_CHECK_DELAY_MS = 8_000;

/** What the shell says about a newer release (`app_update.rs`). */
export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string | null;
  date: string | null;
}

export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'installing'; info: UpdateInfo }
  | { kind: 'failed'; stage: 'check' | 'install'; message: string; info?: UpdateInfo }
  | { kind: 'dismissed' };

/** The shell's two update commands. On success `install` never returns: the app restarts on the new version. */
export interface UpdateShell {
  check(): Promise<UpdateInfo | null>;
  install(): Promise<void>;
}

export const tauriUpdateShell: UpdateShell = {
  check: () => invoke<UpdateInfo | null>('update_check'),
  install: () => invoke<void>('update_install'),
};

/** The shell rejects with its plain sentence; anything else is reduced to its message. */
function messageOf(error: unknown): string {
  if (typeof error === 'string' && error) return error;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}

interface AppUpdateState {
  phase: UpdatePhase;
  check(shell?: UpdateShell): Promise<void>;
  install(shell?: UpdateShell): Promise<void>;
  dismiss(): void;
}

export const useAppUpdate = create<AppUpdateState>((set, get) => ({
  phase: { kind: 'idle' },
  async check(shell = tauriUpdateShell) {
    try {
      const info = await shell.check();
      set({ phase: info ? { kind: 'available', info } : { kind: 'idle' } });
    } catch (error) {
      set({ phase: { kind: 'failed', stage: 'check', message: messageOf(error) } });
    }
  },
  async install(shell = tauriUpdateShell) {
    const { phase } = get();
    if (phase.kind !== 'available') return;
    const { info } = phase;
    set({ phase: { kind: 'installing', info } });
    try {
      await shell.install();
    } catch (error) {
      set({ phase: { kind: 'failed', stage: 'install', message: messageOf(error), info } });
    }
  },
  dismiss() {
    set({ phase: { kind: 'dismissed' } });
  },
}));

/** Check once after the start delay; the returned function cancels a check that has not run yet. */
export function scheduleUpdateCheck(shell: UpdateShell = tauriUpdateShell): () => void {
  const timer = setTimeout(() => void useAppUpdate.getState().check(shell), UPDATE_CHECK_DELAY_MS);
  return () => clearTimeout(timer);
}
