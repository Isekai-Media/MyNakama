import { loadThemes, parseScale } from './tokenFiles.ts';

// The token files, as text, straight from the kit's theme folder.
const themeFiles = import.meta.glob('../src/theme/themes/*.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const byName = Object.fromEntries(Object.entries(themeFiles).map(([path, css]) => [path.split('/').pop()!, css]));

export const THEMES = loadThemes(byName['index.css'] ?? '', byName);

const scaleCss = Object.values(import.meta.glob('../src/theme/scale.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)[0] ?? '';
export const SCALE = parseScale(scaleCss);

const KEY = 'nakama.kit.theme';

/** The theme to open with: `?theme=` in the address, else this viewer's last pick, else the registry's first. */
export function initialTheme(): string {
  const ids = THEMES.map((t) => t.id);
  const asked = new URLSearchParams(window.location.search).get('theme');
  if (asked && ids.includes(asked)) return asked;
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved && ids.includes(saved)) return saved;
  } catch {
    /* no store: the default */
  }
  return ids[0] ?? 'dark';
}

export function applyTheme(id: string): void {
  document.documentElement.dataset.theme = id;
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    /* a blocked store only forgets the pick */
  }
}
