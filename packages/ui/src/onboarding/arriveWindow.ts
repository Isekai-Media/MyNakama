import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '../lib/daemon.ts';

/**
 * The main window's two moves on the Arrive card (design § 11), and nothing else.
 * "Got it" hides the window to the tray. The shell's capability must allow `core:window:allow-hide` for the main
 * window; until it does the call is refused and the window stays open on the app, which is the honest fallback.
 */
export async function hideMainWindow(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await getCurrentWindow().hide();
    return true;
  } catch {
    return false;
  }
}

/**
 * Closing the window on the card dismisses it. The shell's own close handler already hides the window to the tray (or
 * quits when there is no tray), so this listener only records, and it prevents the webview's default destroy so the
 * shell's choice stands. Returns the unlisten.
 */
export async function onMainWindowClose(dismiss: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  try {
    return await getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      dismiss();
    });
  } catch {
    return () => {};
  }
}
