import { daemonHttpUrl } from '../lib/daemon.ts';
import type { ChatEvent, ChatPlatform } from './events.ts';

export async function fetchRecentChat(limit = 200, signal?: AbortSignal): Promise<ChatEvent[]> {
  const res = await fetch(daemonHttpUrl(`/api/chat?limit=${limit}`), { signal });
  if (!res.ok) throw new Error(`chat ${res.status}`);
  const body = (await res.json()) as { events: ChatEvent[] };
  return body.events;
}

export async function sendTestChatMessage(payload?: {
  platform?: ChatPlatform;
  username?: string;
  displayName?: string;
  message?: string;
}): Promise<ChatEvent> {
  const res = await fetch(daemonHttpUrl('/api/chat/test'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  if (!res.ok) throw new Error(`test message ${res.status}`);
  const body = (await res.json()) as { event: ChatEvent };
  return body.event;
}
