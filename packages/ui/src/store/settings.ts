import { create } from 'zustand';
import { getSettings, resetCompanionPrefs, updateSettings, type SettingsPatch, type SettingsSnapshot } from '../api/settings.ts';
import type { CompanionPreferences } from '../lib/companionPrefs.ts';
import type { CompanionLive } from '@nakama/contracts/settings';

interface SettingsStore {
  snapshot: SettingsSnapshot | null;
  /** The last save or load problem, in the daemon's words. */
  error: string | null;
  load: (signal?: AbortSignal) => Promise<void>;
  /** Save a patch now (the layered panels save as you change them). */
  save: (patch: SettingsPatch) => Promise<void>;
  /** Settings → Reset: the five back to their defaults; memories are kept. */
  resetCompanion: () => Promise<void>;
  /** A `companion.prefs` event from elsewhere (the tray, another window). */
  applyCompanion: (prefs: CompanionPreferences) => void;
  /** A `companion.live` event: what the companion is in right now. Before the first load there is nothing to lay it
   *  on, and the load reads it from the snapshot. */
  applyLive: (live: CompanionLive) => void;
}


const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/** The settings the layered Settings pages share, read once and kept in step with the daemon. */
export const useSettings = create<SettingsStore>((set) => ({
  snapshot: null,
  error: null,
  load: async (signal) => {
    try {
      set({ snapshot: await getSettings(signal), error: null });
    } catch (err) {
      if (!signal?.aborted) set({ error: message(err, 'could not load the settings') });
    }
  },
  save: async (patch) => {
    try {
      set({ snapshot: await updateSettings(patch), error: null });
    } catch (err) {
      set({ error: message(err, 'could not save') });
    }
  },
  resetCompanion: async () => {
    try {
      const { memoriesKept: _kept, ...snapshot } = await resetCompanionPrefs();
      set({ snapshot, error: null });
    } catch (err) {
      set({ error: message(err, 'could not reset') });
    }
  },
  applyCompanion: (prefs) =>
    set((s) => (s.snapshot ? { snapshot: { ...s.snapshot, settings: { ...s.snapshot.settings, companion: prefs } } } : {})),
  applyLive: (live) => set((s) => (s.snapshot ? { snapshot: { ...s.snapshot, live } } : {})),
}));
