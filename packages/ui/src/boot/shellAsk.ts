import { isTauri } from '../lib/daemon.ts';
import type { ShellAsk, ShellReply } from './startGate.ts';

/** The shell's word on the start (src-tauri/src/splash.rs sets it on each page load and again when the start settles). */
declare global { interface Window { __nakamaShellStart?: ShellReply } }

/**
 * Reads the shell's word; null outside the desktop shell (a browser, OBS) and in a framed page (the Companion Studio's
 * preview): WebView2 runs the shell's scripts in every frame, but the shell says the word to the top frame only
 * (src-tauri/src/splash.rs `tell`), so a framed page that waited would wait forever and never draw the companion.
 * Inside the shell's own window, no word yet means the page loaded before the
 * shell's page-load hook ran: still starting.
 */
export const askShell: ShellAsk = async () => {
  if (!isTauri() || window.top !== window) return null;
  return window.__nakamaShellStart ?? { state: 'starting', reason: null };
};
