import { create } from 'zustand';
import { getProfile, type ProfileSnapshotV2 } from '../api/profile.ts';
import type { KnownProfile, KnownSnapshot, NakamaProfile } from '../lib/profile.ts';

interface ProfileStore {
  profile: KnownProfile;
  /** The daemon's whole answer (the choices it offers, each module's state); undefined = not read yet. */
  snapshot: KnownSnapshot;
  /** A live `profile.changed`: the profile moves, and the snapshot's copy moves with it. */
  setProfile: (profile: NakamaProfile | null) => void;
  /** A fresh answer from the daemon (a switch's reply). */
  setSnapshot: (snapshot: ProfileSnapshotV2) => void;
  /** Read once from the daemon; live changes then arrive as `profile.changed` on /ws. */
  load: (signal?: AbortSignal) => Promise<void>;
}

export const useProfile = create<ProfileStore>((set) => ({
  profile: undefined,
  snapshot: undefined,
  setProfile: (profile) => set((s) => ({ profile, snapshot: s.snapshot ? { ...s.snapshot, profile } : s.snapshot })),
  setSnapshot: (snapshot) => set({ profile: snapshot.profile, snapshot }),
  load: async (signal) => {
    try {
      const snapshot = await getProfile(signal);
      set({ profile: snapshot.profile, snapshot });
    } catch {
      /* daemon unreachable: keep showing what the app always has */
    }
  },
}));
