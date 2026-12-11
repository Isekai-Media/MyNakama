import { invoke } from '@tauri-apps/api/core';
import type { SendOutcome } from '../talkBox/talkShell.ts';
import type { MenuShell } from './menuModel.ts';

/**
 * The menu's only writes. The presenter window asks the shell; the shell makes the same typed send as the talk
 * box (`presenter_menu_send` calls `talk_box::send_sentence`). The page never sees the token.
 * `presenter_menu_can_send` is a yes or no, the same check as the talk box.
 */
export const tauriMenuShell: MenuShell = {
  send: (text) => invoke<SendOutcome>('presenter_menu_send', { text }),
  canSend: () => invoke<boolean>('presenter_menu_can_send'),
};
