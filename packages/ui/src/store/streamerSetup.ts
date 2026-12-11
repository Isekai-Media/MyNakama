import { create } from 'zustand';
import { getStreamerSetup, patchStreamerSetup, type StreamerSetupPatch, type StreamerSetupView } from '../api/streamerSetup.ts';

interface StreamerSetupStore {
  /** null = not read yet, or the daemon could not say (the app is never blocked by the setup). */
  view: StreamerSetupView | null;
  /** Opened again from the Streamer tab's "Finish setting up". */
  opened: boolean;
  load: (signal?: AbortSignal) => Promise<void>;
  patch: (patch: StreamerSetupPatch) => Promise<void>;
  open: () => void;
  /** Close it; a due setup ends for good (it is offered once). */
  leave: () => Promise<void>;
}

export const useStreamerSetup = create<StreamerSetupStore>((set, get) => ({
  view: null,
  opened: false,
  load: async (signal) => {
    try {
      set({ view: await getStreamerSetup(signal) });
    } catch {
      /* unknown: the app shows as usual */
    }
  },
  patch: async (patch) => {
    set({ view: await patchStreamerSetup(patch) });
  },
  open: () => set({ opened: true }),
  leave: async () => {
    if (get().view?.due) {
      try {
        set({ view: await patchStreamerSetup({ due: false }) });
      } catch {
        set((s) => ({ view: s.view ? { ...s.view, due: false } : s.view }));
      }
    }
    set({ opened: false });
  },
}));
