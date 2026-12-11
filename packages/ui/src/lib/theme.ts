/** The app's theme: one of the kit's themes, kept per viewer, applied as data-theme on <html>. Dark is the default.
 *  The values live in the kit (packages/kit/src/theme/themes); a new theme there is one more entry here. */
export const THEMES = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'purple', label: 'Purple' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];
export const DEFAULT_THEME: ThemeId = 'dark';
export const THEME_KEY = 'nakama-theme';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The browser's storage, or null where reading it throws (a sandboxed frame, like the studio's stage preview). */
export function themeStore(scope: { localStorage?: Store } | undefined = typeof window === 'undefined' ? undefined : window): Store | null {
  try {
    return scope?.localStorage ?? null;
  } catch {
    return null;
  }
}
const isTheme = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v);

/** The saved theme; anything unknown, or a store that refuses, is the default. */
export function loadTheme(store: Store | null): ThemeId {
  try {
    const saved = store?.getItem(THEME_KEY);
    return isTheme(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Apply a theme now and remember it; a blocked store only forgets. */
export function applyTheme(id: ThemeId, root: { dataset: DOMStringMap } = document.documentElement, store: Store | null = themeStore()): void {
  root.dataset.theme = id;
  try {
    store?.setItem(THEME_KEY, id);
  } catch {
    /* forgotten on the next start */
  }
}
