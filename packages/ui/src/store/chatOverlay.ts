import { create } from 'zustand';
import { normalizeChatOverlay, type ChatOverlaySettings } from '@nakama/contracts/settings';

interface ChatOverlayStore {
  settings: ChatOverlaySettings | undefined;
  setSettings: (value: unknown) => void;
}

export const useChatOverlay = create<ChatOverlayStore>(set => ({
  settings: undefined,
  setSettings: value => set({ settings: value === undefined ? undefined : normalizeChatOverlay(value) }),
}));
