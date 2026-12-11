import { daemonHttpUrl } from '../lib/daemon.ts';
import type { ReplyEvent } from './events.ts';

export async function fetchRecentReplies(limit = 200, signal?: AbortSignal): Promise<ReplyEvent[]> {
  const res = await fetch(daemonHttpUrl(`/api/replies?limit=${limit}`), { signal });
  if (!res.ok) throw new Error(`replies ${res.status}`);
  const body = (await res.json()) as { events: ReplyEvent[] };
  return body.events;
}
