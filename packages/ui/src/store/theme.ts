import { create } from 'zustand';
import { applyTheme, loadTheme, themeStore, type ThemeId } from '../lib/theme.ts';

/** The theme in use, so every switch (the header's, later Settings') shows the same one. main.tsx applies the saved
 *  theme before the first paint; `set` applies and saves a new one (lib/theme.ts). */
interface ThemeStore {
  theme: ThemeId;
  set: (theme: ThemeId) => void;
}

export const useTheme = create<ThemeStore>((set) => ({
  theme: loadTheme(themeStore()),
  set: (theme) => {
    applyTheme(theme);
    set({ theme });
  },
}));
