import { useState } from 'react';
import { Btn, Icon } from '@nakama/kit';
import { openChat } from '../lib/chatWidget.ts';
import { isTauri } from '../lib/daemon.ts';
import { useConnection, type DaemonState } from '../store/connection.ts';

/** The companion's chat (its CLI page): the Overview's button under "Your companion", and the Personas page's. Kept
 *  here by name and value, because the Personas page imports it. */
export const OPEN_CHAT_LABEL = 'Open chat';
/** The streamer's Nakama Chat window: in the Streamer section's Chat card. */
export const OPEN_STREAM_CHAT_LABEL = 'Open stream chat';
export const OPEN_CHAT_HINT_SHELL = 'Opens the Nakama Chat window, or brings it forward if it is already open.';
export const OPEN_CHAT_HINT_BROWSER = 'Opens Nakama Chat in your browser.';
export const OPEN_CHAT_DAEMON_DOWN = 'Chat opens once Nakama reaches its daemon.';
export const OPEN_CHAT_FAILED = 'Could not open Nakama Chat.';

/** What the button can do now: it opens once Nakama reaches its daemon. No chat platform still opens the window (it
 *  shows the desk's own empty state); the button says nothing of it, because the Streamer.bot card already does. */
export function openChatState(daemon: DaemonState): { disabled: boolean; note: 'daemon' | null } {
  return daemon === 'connected' ? { disabled: false, note: null } : { disabled: true, note: 'daemon' };
}

/** One press: clears the last message, then shows a refusal's own message (the shell's, the opener's). */
export async function runOpenChat(open: () => Promise<void>, setStatus: (status: string) => void): Promise<void> {
  setStatus('');
  try { await open(); }
  catch (error) { setStatus(error instanceof Error ? error.message : OPEN_CHAT_FAILED); }
}

/** The one way into Nakama Chat, the stream's chat window: in the Streamer section's Chat card only. */
export function OpenStreamChatButton() {
  const daemon = useConnection((s) => s.daemon);
  const [status, setStatus] = useState('');
  const { disabled, note } = openChatState(daemon);
  const hint = note === 'daemon' ? OPEN_CHAT_DAEMON_DOWN : isTauri() ? OPEN_CHAT_HINT_SHELL : OPEN_CHAT_HINT_BROWSER;
  return (
    <span data-open-chat className="flex flex-wrap items-center gap-2 type-hint">
      {note === 'daemon' && <span>{OPEN_CHAT_DAEMON_DOWN}</span>}
      {status && <span role="alert" className="text-action">{status}</span>}
      <Btn variant="primary" icon={<Icon name="chat" />} disabled={disabled} title={hint} onClick={() => void runOpenChat(openChat, setStatus)}>
        {OPEN_STREAM_CHAT_LABEL}
      </Btn>
    </span>
  );
}
