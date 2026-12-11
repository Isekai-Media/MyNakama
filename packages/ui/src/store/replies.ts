import { create } from 'zustand';
import type { ReplyEvent } from '../api/events.ts';

const RING = 200;

export type ReplyStatus = 'working' | 'draft' | 'sent' | 'failed' | 'skipped';

/** Normalized view of a persona's reply to one chat message. */
export interface ReplyView {
  key: string; // `${chatId}:${personaId}`
  chatId: string;
  personaId: string;
  status: ReplyStatus;
  /** Reply text for draft/sent, and for a skip or failure that withheld a drafted reply (its `unposted` text). */
  text?: string;
  /** Reason code for skipped/failed. */
  reason?: string;
  detail?: string;
  /** SB action invoked, for sent. */
  action?: string;
  /** What triggered the work, for the 'working' status. */
  trigger?: 'mention' | 'command';
  ts: number;
}

interface RepliesStore {
  /** Newest-last list of normalized reply views. */
  views: ReplyView[];
  /** Index by chatId for fast lookup from a ChatMessageRow. */
  byChatId: Record<string, ReplyView[]>;
  push: (event: ReplyEvent) => void;
  setAll: (events: ReplyEvent[]) => void;
}

function keyOf(e: { chatId: string; personaId: string }): string {
  return `${e.chatId}:${e.personaId}`;
}

function viewFromEvent(e: ReplyEvent, prev?: ReplyView): ReplyView {
  const base: ReplyView = prev ?? {
    key: keyOf(e),
    chatId: e.chatId,
    personaId: e.personaId,
    status: 'draft',
    ts: e.ts,
  };
  switch (e.type) {
    case 'reply.working':
      return { ...base, status: 'working', trigger: e.trigger, ts: e.ts };
    case 'reply.draft':
      return { ...base, status: 'draft', text: e.text, ts: e.ts };
    case 'reply.sent':
      return { ...base, status: 'sent', text: e.text, action: e.action, ts: e.ts };
    case 'reply.failed':
      return { ...base, status: 'failed', reason: e.reason, detail: e.detail, ts: e.ts, ...(e.unposted ? { text: e.unposted.text } : {}) };
    case 'reply.skipped':
      return { ...base, status: 'skipped', reason: e.reason, detail: e.detail, ts: e.ts, ...(e.unposted ? { text: e.unposted.text } : {}) };
  }
}

/** Status precedence — a later, more-final status wins. 'working' is lowest so
 *  any real outcome (draft/skip/fail/sent) replaces the live spinner. */
const RANK: Record<ReplyStatus, number> = { working: 0, draft: 1, skipped: 2, failed: 3, sent: 4 };

function reindex(views: ReplyView[]): Record<string, ReplyView[]> {
  const out: Record<string, ReplyView[]> = {};
  for (const v of views) {
    const arr = out[v.chatId] ?? [];
    arr.push(v);
    out[v.chatId] = arr;
  }
  return out;
}

function upsert(views: ReplyView[], event: ReplyEvent): ReplyView[] {
  const key = keyOf(event);
  const idx = views.findIndex((v) => v.key === key);
  if (idx === -1) {
    const next = [...views, viewFromEvent(event)];
    if (next.length > RING) next.splice(0, next.length - RING);
    return next;
  }
  const prev = views[idx]!;
  const candidate = viewFromEvent(event, prev);
  // Don't let a late-arriving draft clobber a sent/failed/skipped terminal.
  if (RANK[candidate.status] < RANK[prev.status]) return views;
  const next = [...views];
  next[idx] = candidate;
  return next;
}

export const useReplies = create<RepliesStore>((set) => ({
  views: [],
  byChatId: {},
  push: (event) =>
    set((state) => {
      const views = upsert(state.views, event);
      return { views, byChatId: reindex(views) };
    }),
  setAll: (events) =>
    set((state) => {
      // From the current views, not empty: a live event that landed after the history was fetched stays, and
      // `upsert` keeps the more final status of the two.
      let views: ReplyView[] = state.views;
      for (const e of events) views = upsert(views, e);
      return { views, byChatId: reindex(views) };
    }),
}));
