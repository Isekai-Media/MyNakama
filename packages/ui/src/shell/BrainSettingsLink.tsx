/**
 * The tray's "No brain yet" line lands here (desktop mode C7a). The shell shows the main window and sends
 * `OPEN_BRAIN_SETTINGS_EVENT` to it; the page routes itself to Settings › Brain. A webview navigate would reload the
 * page (BrowserRouter) and drop a live mic, so the shell never navigates the window itself.
 */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { OPEN_BRAIN_SETTINGS_EVENT } from '@nakama/contracts/onboarding';
import { isTauri } from '../lib/daemon.ts';

/** Settings › Brain (pages/settings/panels/registry.ts, panel `brain`). */
export const BRAIN_SETTINGS_PATH = '/settings/more/brain';

/** The shell's main window (`window::MAIN_LABEL`), the only window the tray's event is for. Every other webview (the
 *  desktop presenter, the chat widget, the stage preview) loads this same App and must never follow it. */
export const MAIN_WINDOW_LABEL = 'main';

/** Subscribe to one shell event; resolves to its unsubscribe (the shape of a window's own `listen`). */
export type ShellSubscribe = (event: string, handler: () => void) => Promise<() => void>;

/** Route to Settings › Brain each time the shell asks, in the main window only: any other window never subscribes, so
 *  no event routes it. Returns the stop; a subscription that resolves after the stop is undone at once, and an event
 *  after the stop routes nowhere. */
export function followBrainSettings(
  windowLabel: string,
  subscribe: ShellSubscribe,
  go: (path: string) => void,
): () => void {
  if (windowLabel !== MAIN_WINDOW_LABEL) return () => undefined;
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  subscribe(OPEN_BRAIN_SETTINGS_EVENT, () => {
    if (!stopped) go(BRAIN_SETTINGS_PATH);
  })
    .then((stop) => {
      if (stopped) stop();
      else unsubscribe = stop;
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    unsubscribe?.();
  };
}

/** Mounted once at the router root, so every webview mounts it. Two locks keep the others still: the label gate in
 *  `followBrainSettings`, and the listen is the window's own (target: this window), never the global `listen` from
 *  `@tauri-apps/api/event`, which registers for target `Any` and hears an event sent to any window. The shell sends it
 *  with `emit_to("main", …)`. */
export function BrainSettingsLink(): null {
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;
  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWebviewWindow();
    return followBrainSettings(win.label, (event, handler) => win.listen(event, handler), (path) => void go.current(path));
  }, []);
  return null;
}
