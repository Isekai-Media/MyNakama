import { openUrl } from '@tauri-apps/plugin-opener';
import { isTauri } from './daemon.ts';

/** The only kinds of link the app hands to the browser (the shell's capability allows the same). */
const OPENABLE = /^(https?:|mailto:|tel:)/i;

/** Open an outside link in the user's default browser: through the Tauri opener plugin in the desktop
 *  app, a new tab in a plain browser. Anything that is not a web, mail or phone link is ignored. */
export async function openExternal(url: string): Promise<void> {
  if (!OPENABLE.test(url)) return;
  if (isTauri()) {
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
