/** The theme switch: dark unless the viewer chose another kit theme; the choice is applied to <html> and kept. */
import { expect, it } from 'vitest';
import { applyTheme, DEFAULT_THEME, loadTheme, THEME_KEY, THEMES, themeStore } from './theme.ts';

const memory = (seed: Record<string, string> = {}) => {
  const data = { ...seed };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
};

it('dark is the default: no store, an empty store, an unknown value, a store that throws', () => {
  expect(DEFAULT_THEME).toBe('dark');
  expect(loadTheme(null)).toBe('dark');
  expect(loadTheme(memory())).toBe('dark');
  expect(loadTheme(memory({ [THEME_KEY]: 'neon' }))).toBe('dark');
  expect(loadTheme({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined })).toBe('dark');
});

it('a saved kit theme is read back, and applying one sets data-theme and saves it', () => {
  expect(loadTheme(memory({ [THEME_KEY]: 'purple' }))).toBe('purple');
  const root = { dataset: {} as DOMStringMap };
  const store = memory();
  applyTheme('light', root, store);
  expect(root.dataset.theme).toBe('light');
  expect(store.data[THEME_KEY]).toBe('light');
  expect(() => applyTheme('dark', root, { getItem: () => null, setItem: () => { throw new Error('blocked'); } })).not.toThrow();
});

it('the Settings row offers every kit theme, dark first', () => {
  expect(THEMES.map((t) => t.id)).toEqual(['dark', 'light', 'purple']);
});

it('a frame whose storage throws on read (the studio stage preview) gets no store, and the theme still applies', () => {
  const blocked = { get localStorage(): never { throw new Error('Access is denied for this document.'); } };
  expect(themeStore(blocked)).toBeNull();
  expect(loadTheme(themeStore(blocked))).toBe(DEFAULT_THEME);
  const root = { dataset: {} as DOMStringMap };
  applyTheme('purple', root, themeStore(blocked));
  expect(root.dataset.theme).toBe('purple');
  const store = { getItem: () => 'light', setItem: () => undefined };
  expect(themeStore({ localStorage: store })).toBe(store);
});
