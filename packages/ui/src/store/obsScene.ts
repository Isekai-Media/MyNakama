import { create } from 'zustand';
import type { ObsSceneSnapshot } from '../api/obsScenes.ts';

/**
 * What the daemon last said of OBS (connected or not, the scene, live or not), for the screens. The shell feeds it
 * (shell/AppNav.tsx holds the one watch for as long as the app's frame is up); a screen only reads it. Null until
 * the first answer.
 */
interface ObsSceneStore {
  snapshot: ObsSceneSnapshot | null;
  set: (snapshot: ObsSceneSnapshot) => void;
}

export const useObsScene = create<ObsSceneStore>((set) => ({
  snapshot: null,
  set: (snapshot) => set({ snapshot }),
}));
