import { create } from 'zustand';
import type { ChatEvent } from '../api/events.ts';
import type { ChatHiddenEvent, ChatRestoredEvent, ChatVisibility } from '@nakama/contracts/events';
import { daemonHttpUrl } from '../lib/daemon.ts';

const RING = 500;
/** Said on the desk when a hide or unhide could not be written anywhere (the event's `persisted: false`). */
export const HIDE_NOT_KEPT = 'That hide is in force now, but Nakama could not save it: it will not survive a restart.';
export const UNHIDE_NOT_KEPT = 'That line is shown again now, but Nakama could not save it: it will be hidden again after a restart.';
/**
 * Defence-in-depth dedupe. The daemon publishes each chat event exactly once,
 * but the UI WebSocket has been observed to receive duplicates in some
 * timing windows (StrictMode double-mount, transient socket overlap during
 * Vite HMR). Dropping events whose id is already in the ring keeps the feed
 * honest no matter the cause.
 *
 * If you see "[useChat] dedupe dropped …" in the browser console, the WS
 * path is still over-delivering — investigate at that point.
 */
interface ChatStore {
  events: ChatEvent[];
  hiddenIds: ReadonlySet<string>;
  hide: (event: ChatHiddenEvent) => void;
  restore: (event: ChatRestoredEvent) => void;
  visibility: ChatVisibility | null;
  visibilityError: string | null;
  /** The last hide or unhide that could not be kept, in plain words; it stays said for the page's life. */
  unkept: string | null;
  refreshVisibility: () => Promise<void>;
  sb: 'connected' | 'disconnected' | 'reconnecting';
  push: (event: ChatEvent) => void;
  setAll: (events: ChatEvent[]) => void;
  setSbState: (state: 'connected' | 'disconnected' | 'reconnecting') => void;
}

function dedupeById(events: ChatEvent[]): ChatEvent[] {
  const seen = new Set<string>();
  const out: ChatEvent[] = [];
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

export const useChat = create<ChatStore>((set, get) => ({
  events: [],
  hiddenIds: new Set(),
  visibility: null,
  visibilityError: null,
  unkept: null,
  refreshVisibility: async () => {
    const before = get();
    const request = ++refreshRequest;
    const epoch = visibilityEpoch;
    try {
      const response = await fetch(daemonHttpUrl('/api/chat/hidden'));
      if (!response.ok) throw Error('visibility unavailable');
      const visibility = await response.json() as ChatVisibility;
      if (request !== refreshRequest || epoch !== visibilityEpoch) return;
      const atStart = new Set(before.events.map(row => row.id));
      const live = get().events.filter(row => !atStart.has(row.id));
      applyVisibility(visibility, live, true);
    } catch {
      if (request === refreshRequest && epoch === visibilityEpoch) set({ visibilityError: 'Hidden chat could not be loaded. Retry when connected.' });
    }
  },
  restore: (event) => { if (event.persisted === false) set({ unkept: UNHIDE_NOT_KEPT }); applyVisibility(event.visibility); },
  hide: (event) => {
    if (event.persisted === false) set({ unkept: HIDE_NOT_KEPT });
    if (event.visibility) { applyVisibility(event.visibility); return; }
    visibilityEpoch++;
    set(state => {
      const hiddenIds = new Set([...state.hiddenIds, ...event.ids]);
      for (const row of state.events) {
        if (event.user && row.platform === event.user.platform && row.userId === event.user.userId) hiddenIds.add(row.id);
      }
      // Compatibility with the first form of the hidden-line event, from before the daemon stated visibility itself.
      return { hiddenIds, events: state.events.filter(row => !hiddenIds.has(row.id)) };
    });
  },
  sb: 'disconnected',
  push: (event) => {
    if (get().hiddenIds.has(event.id)) return;
    if (get().visibility?.marks.some(mark => mark.scope === 'user' && mark.platform === event.platform && mark.userId === event.userId)) return;
    const current = get().events;
    // Hot path: check the tail first — duplicates almost always arrive close
    // together. Falls back to a full scan only when the recent tail misses.
    const tailWindow = Math.min(current.length, 32);
    for (let i = current.length - 1; i >= current.length - tailWindow; i--) {
      if (current[i]?.id === event.id) {
        console.warn('[useChat] dedupe dropped duplicate', event.id, event.message);
        return;
      }
    }
    if (tailWindow < current.length && current.some((e) => e.id === event.id)) {
      console.warn('[useChat] dedupe dropped duplicate (older tail)', event.id);
      return;
    }
    set((state) => {
      const next = [...state.events, event];
      if (next.length > RING) next.splice(0, next.length - RING);
      return { events: next };
    });
  },
  // Once authoritative visibility arrives, legacy page history cannot overwrite it.
  setAll: (events) => set(state => state.visibility ? {} : ({ events: dedupeById(events).filter(row => !state.hiddenIds.has(row.id)).slice(-RING) })),
  setSbState: (sb) => set({ sb }),
}));

let visibilityEpoch = 0;
let refreshRequest = 0;
const retiredSessions = new Set<string>();
function applyVisibility(visibility: ChatVisibility, live: ChatEvent[] = [], refresh = false): void {
  const current = useChat.getState().visibility;
  if (!visibility || !Array.isArray(visibility.events) || !Array.isArray(visibility.marks)) return;
  if (current?.session !== visibility.session && retiredSessions.has(visibility.session)) return;
  if (current?.session === visibility.session && visibility.revision < current.revision) return;
  if (current?.session === visibility.session && visibility.revision === current.revision && !refresh) return;
  if (current && current.session !== visibility.session) retiredSessions.add(current.session);
  visibilityEpoch++;
  const hiddenIds = new Set(visibility.marks.filter(mark => mark.scope === 'line').map(mark => mark.chatEventId));
  const visible = (row: ChatEvent) => !hiddenIds.has(row.id) && !visibility.marks.some(mark => mark.scope === 'user'
    && mark.platform === row.platform && mark.userId === row.userId);
  // A POST response can trail later chat.message frames. Preserve those live rows;
  // authoritative refresh replaces history, retaining only arrivals during its request.
  const concurrent = !refresh && (!current || current.session === visibility.session) ? useChat.getState().events : [];
  useChat.setState({ visibility, visibilityError: null, hiddenIds,
    events: dedupeById([...visibility.events, ...concurrent, ...live]).filter(visible).sort((a, b) => a.ts - b.ts).slice(-RING) });
}
