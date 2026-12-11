import { create } from 'zustand';
import { updateSettings } from '../api/settings.ts';
import { DEFAULT_CHAT_WINDOW, normalizeChatWindow, type ChatWindowSettings } from '@nakama/contracts/settings';
import { appendStripUtterance, type StripReply } from '../pages/chatWindow/spokenStrip.ts';

interface ChatWindowStore {
  /** The saved block; undefined until the hello, or from a daemon older than the block. */
  settings: ChatWindowSettings | undefined;
  /** The strip's lines live here, not in the page, so a visit to the gear and back keeps them. */
  replies: readonly StripReply[];
  setSettings: (value: unknown) => void;
  pushUtterance: (raw: unknown) => void;
  /** The strip's edge control: changes the one collapsed state at once and saves it to the block. */
  toggleStrip: () => void;
}

export const selectStripCollapsed = (state: Pick<ChatWindowStore, 'settings'>): boolean =>
  (state.settings ?? DEFAULT_CHAT_WINDOW).stripCollapsed;

export const useChatWindow = create<ChatWindowStore>((set, get) => ({
  settings: undefined,
  replies: [],
  setSettings: value => set({ settings: value === undefined ? undefined : normalizeChatWindow(value) }),
  pushUtterance: raw => {
    const replies = appendStripUtterance(get().replies, raw);
    if (replies !== get().replies) set({ replies });
  },
  toggleStrip: () => {
    const settings = get().settings ?? DEFAULT_CHAT_WINDOW;
    const stripCollapsed = !settings.stripCollapsed;
    set({ settings: { ...settings, stripCollapsed } });
    // A failed save keeps the click on screen; the next hello says what is really saved.
    void updateSettings({ chatWindow: { stripCollapsed } }).catch(() => {});
  },
}));
