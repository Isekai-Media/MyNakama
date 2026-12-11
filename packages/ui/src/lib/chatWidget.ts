import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getSettings } from '../api/settings.ts';
import { daemonHttpUrl, isTauri } from './daemon.ts';
import { CHAT_WINDOW_ROUTE } from '../pages/chatWindow/route.ts';
import { getProfile } from '../api/profile.ts';
import { moduleWanted, MODULE_IDS } from '@nakama/contracts/modules';
import { openExternal } from './openLink.ts';

const CHAT_WIDGET_LABEL = 'nakama-chat';

/** Copyable links always use the daemon address, including inside the packaged shell. */
export const deskUrl = (): string => daemonHttpUrl(CHAT_WINDOW_ROUTE);

export async function copyDeskUrl(url: string, clipboard: Pick<Clipboard, 'writeText'> | undefined = globalThis.navigator?.clipboard): Promise<string> {
  try {
    if (!clipboard) throw new Error('no clipboard');
    await clipboard.writeText(url);
    return 'Copied.';
  } catch {
    return 'Could not copy. Select the address and copy it by hand.';
  }
}

export function isChatWidget(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri() && getCurrentWindow().label === CHAT_WIDGET_LABEL;
  } catch {
    // Shell metadata may be unavailable while rendering outside its initialized webview.
    return false;
  }
}

async function openChatWidget(): Promise<void> {
  if (isTauri()) await invoke('open_chat_widget');
}

/** The one open-chat door every screen uses: the installed window in the shell (the shell focuses one already open),
 *  the desk address in the browser anywhere else, so the way in is never missing. A refusal reaches the caller. */
export async function openChat(): Promise<void> {
  if (isTauri()) await openChatWidget();
  else await openExternal(deskUrl());
}

export async function closeChatWidget(): Promise<void> {
  if (isChatWidget()) await getCurrentWindow().close();
}

let startup: Promise<void> | undefined;
/** Called once by the main window after daemon URL initialization; never from the desk or OBS. */
export function openChatWidgetAtStart(): Promise<void> {
  if (!isTauri() || getCurrentWindow().label !== 'main') return Promise.resolve();
  // The preference first; the daemon's profile answer only when it asks to open (the chat window needs the chat watcher).
  return startup ??= getSettings().then(async snapshot => {
    if (snapshot.settings.chatWindow?.openAtStart !== true) return;
    if (moduleWanted(await getProfile(), MODULE_IDS.chatWatcher)) await openChatWidget();
  });
}
