import { fetchHealth } from '../api/health.ts';
import { fetchRecentReplies } from '../api/replies.ts';
import { fetchRecentChat } from '../api/chat.ts';
import { useConnection } from './connection.ts';
import { usePersonas } from './personas.ts';
import { useReplies } from './replies.ts';
import { useChat } from './chat.ts';
import { useSettings } from './settings.ts';
import { mergeChatHistory } from '../pages/chatOverlayOptions.ts';

// Readers with component-owned state (the CLI self-check) join the same recovery.
const readers = new Set<() => Promise<void>>();
export function registerPanelReader(refresh: () => Promise<void>): () => void {
  readers.add(refresh);
  return () => { readers.delete(refresh); };
}

export async function refreshPanel(): Promise<void> {
  await Promise.allSettled([
    fetchHealth().then(health => useConnection.getState().setHealth(health))
      .catch(error => useConnection.getState().setError(error instanceof Error ? error.message : 'health unavailable')),
    usePersonas.getState().refresh(),
    fetchRecentReplies().then(events => {
      // Merge through the status-precedence guard: live outcomes may arrive during the read.
      for (const event of events) useReplies.getState().push(event);
    }),
    fetchRecentChat().then(events => useChat.getState().setAll(mergeChatHistory(events, useChat.getState().events))),
    // Settings a page already shows are re-read, so a `companion.live` missed while the socket was down heals.
    ...(useSettings.getState().snapshot ? [useSettings.getState().load()] : []),
    ...Array.from(readers, refresh => Promise.resolve().then(refresh)),
  ]);
}
