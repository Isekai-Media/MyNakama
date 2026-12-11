import { create } from 'zustand';
import { getVoiceInstall, startVoiceInstall, type VoiceInstallSnapshot } from '../../api/voiceInstall.ts';

/** How often a running install is read again. */
export const VOICE_INSTALL_POLL_MS = 1000;

interface VoiceInstallStore {
  /** null = not read yet. */
  snapshot: VoiceInstallSnapshot | null;
  /** The daemon could not be asked (not an install failure: that one is the snapshot's own sentence). */
  error: string | null;
  load: (signal?: AbortSignal) => Promise<void>;
  /** Start, retry (it resumes) or join the running install. Resolves once the daemon answered, never at the end. */
  start: () => Promise<void>;
}

let polling = false;

/**
 * THE ONE VOICE INSTALL STATE in the page (the mic rule and the Settings place read the same): the snapshot,
 * read again every second while the install runs, wherever the user is. The install itself runs in the daemon, so
 * leaving a screen never stops it.
 */
export const useVoiceInstallStore = create<VoiceInstallStore>((set, get) => {
  const poll = async (): Promise<void> => {
    if (polling) return;
    polling = true;
    try {
      while (get().snapshot?.state === 'installing') {
        await new Promise((r) => setTimeout(r, VOICE_INSTALL_POLL_MS));
        try {
          set({ snapshot: await getVoiceInstall(), error: null });
        } catch (err) {
          set({ error: err instanceof Error ? err.message : 'Nakama could not be asked about the voice install.' });
        }
      }
    } finally {
      polling = false;
    }
  };
  return {
    snapshot: null,
    error: null,
    load: async (signal) => {
      try {
        set({ snapshot: await getVoiceInstall(signal), error: null });
        void poll();
      } catch (err) {
        if (!signal?.aborted) set({ error: err instanceof Error ? err.message : 'Nakama could not be asked about the voice install.' });
      }
    },
    start: async () => {
      try {
        set({ snapshot: await startVoiceInstall(), error: null });
        void poll();
      } catch (err) {
        set({ error: err instanceof Error ? err.message : 'The voice install could not start.' });
      }
    },
  };
});
