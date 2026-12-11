import { useEffect } from 'react';
import { fetchRecentChat } from '../api/chat.ts';
import { fetchRecentReplies } from '../api/replies.ts';
import { useChat } from '../store/chat.ts';
import { useReplies } from '../store/replies.ts';

/** How many retained chat lines and replies a chat view reads when it opens. */
const CHAT_HISTORY = 200;

/**
 * Seeds the chat and reply stores from the daemon's retained history when a chat view mounts (the live feed adds the
 * rest). A failed read is ignored: the live feed still fills the view. Was the Streamer chat panel's own effect.
 */
export function useChatHistory(): void {
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetchRecentChat(CHAT_HISTORY, controller.signal)
      .then((list) => { if (!cancelled) useChat.getState().setAll(list); })
      .catch(() => { /* the live feed picks up new events anyway */ });
    fetchRecentReplies(CHAT_HISTORY, controller.signal)
      .then((list) => { if (!cancelled) useReplies.getState().setAll(list); })
      .catch(() => { /* ignore */ });
    return () => { cancelled = true; controller.abort(); };
  }, []);
}
