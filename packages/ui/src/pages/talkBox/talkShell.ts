import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { TalkToggle } from './toggles.ts';

/**
 * The talk box's only writes: the shell's fixed commands (security read, option a).
 * This window never holds the panel token, so it never writes to the daemon itself: each action names itself and its
 * one value, and the shell makes the call with the token it carries. Reads stay the page's own (the open GETs).
 */
const TALK_OPENED_EVENT = 'talk-opened';
/** The most the box sends; the shell refuses more (`talk_box.rs` SEND_MAX_CHARS). */
export const TALK_MAX_CHARS = 4000;

/** A send's end, as the shell says it (`talk_box.rs` SendOutcome). Only a reply carries text. */
export type SendOutcome =
  | { kind: 'reply'; text: string }
  | { kind: 'silent' | 'busy' | 'held' | 'dropped' | 'no-brain' | 'persona-off' | 'waking' | 'no-token' | 'in-flight' | 'too-long' | 'empty' | 'failed' };
/** A switch's end (`talk_box.rs` ToggleOutcome). */
type ToggleOutcome = { kind: 'done'; on: boolean } | { kind: 'no-token' | 'voice-not-installed' | 'failed' };
type OpenTarget = 'nakama' | 'brain-settings';

export interface TalkShell {
  send(text: string): Promise<SendOutcome>;
  toggle(name: TalkToggle, on: boolean): Promise<ToggleOutcome>;
  open(target: OpenTarget): Promise<void>;
  close(): Promise<void>;
  canSend(): Promise<boolean>;
  /** The shell showed the box again: read afresh. Returns the unlisten. */
  onOpened(run: () => void): Promise<() => void>;
}

export const tauriTalkShell: TalkShell = {
  send: (text) => invoke<SendOutcome>('talk_send', { text }),
  toggle: (name, on) => invoke<ToggleOutcome>('talk_toggle', { name, on }),
  open: (target) => invoke<void>('talk_open', { target }),
  close: () => invoke<void>('talk_close'),
  canSend: () => invoke<boolean>('talk_can_send'),
  onOpened: (run) => listen(TALK_OPENED_EVENT, () => run()),
};
